import { expect, test, type Page } from "@playwright/test";

// The agent settings page mounts inside the settings shell, so the shell's own
// reads are mocked too. Every write is intercepted: an audit run never touches a
// real key or a real spend cap.

const SECRET = "sk-audit-1234567890abcdef";

function catalog() {
  const profile = {
    id: "legacy",
    name: "My existing provider",
    binding: "openai",
    base_url: "https://example.invalid/v1",
    api_key: "***",
    api_version: "2025-01-01",
    extra_headers: {},
    api_format: "openai_chat",
    models: [
      {
        id: "legacy-model",
        name: "gpt-4.1-mini",
        model: "gpt-4.1-mini",
        context_window: "128000",
        temperature: "0.3",
      },
    ],
  };
  return {
    version: 1,
    connections: [],
    services: Object.fromEntries(
      ["llm", "task", "embedding", "search", "tts", "stt", "imagegen", "videogen"].map(
        (service) => [
          service,
          service === "llm"
            ? {
                active_profile_id: "legacy",
                active_model_id: "legacy-model",
                profiles: [profile],
              }
            : { active_profile_id: null, active_model_id: null, profiles: [] },
        ],
      ),
    ),
  };
}

interface AgentState {
  agent_enabled: boolean;
  can_manage_limits: boolean;
  provider: string | null;
  model: string | null;
  key: {
    configured: boolean;
    last4: string | null;
    provider: string | null;
    updated_at: string | null;
  };
  limits: {
    daily_usd: number | null;
    daily_tokens: number | null;
    monthly_usd: number | null;
  };
  usage_today: { date: string; usd: number; tokens: number; turns: number } | null;
  key_source: "user" | "workspace" | "platform" | null;
}

async function mockAgent(
  page: Page,
  overrides: { admin?: boolean; agentEnabled?: boolean; savedKey?: boolean } = {},
) {
  const admin = overrides.admin ?? true;
  const state: AgentState = {
    agent_enabled: overrides.agentEnabled ?? false,
    can_manage_limits: admin,
    provider: "openai",
    model: "gpt-4.1-mini",
    key: overrides.savedKey
      ? {
          configured: true,
          last4: "9f3a",
          provider: "openai",
          updated_at: "2026-11-23T10:00:00Z",
        }
      : { configured: false, last4: null, provider: null, updated_at: null },
    limits: { daily_usd: 5, daily_tokens: 100_000, monthly_usd: null },
    usage_today: { date: "2026-11-23", usd: 1.25, tokens: 4200, turns: 7 },
    key_source: overrides.savedKey ? "user" : "platform",
  };
  const writes: { path: string; body: unknown }[] = [];

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const body = method === "GET" ? null : request.postDataJSON();
    if (path.startsWith("/api/agent/")) writes.push({ path, body });

    if (path === "/api/auth/status") {
      return route.fulfill({
        json: {
          enabled: false,
          authenticated: true,
          is_admin: admin,
          preset: admin ? null : "standard",
        },
      });
    }
    if (path === "/api/v1/auth/session") {
      return route.fulfill({
        json: {
          user: { id: "u1", email: "owner@example.com", display_name: "Owner", email_verified: true },
          tenant: { id: "t1", name: "My workspace", kind: "personal" },
          memberships: [{ tenant_id: "t1", name: "My workspace", role: "owner" }],
          csrf_token: "csrf-test",
          permissions: [],
        },
      });
    }
    if (path === "/api/v1/ui/context") {
      return route.fulfill({
        json: {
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
            { key: "learn", label: "Learn", sections: [{ key: "home", label: "Home", href: "/", population: "all" }] },
          ],
          labels: {},
          unsupported: [],
        },
      });
    }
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
    if (path === "/api/agent/settings") {
      if (method === "PUT") {
        state.provider = (body as { provider: string }).provider;
        state.model = (body as { model: string | null }).model;
      }
      return route.fulfill({ json: state });
    }
    if (path === "/api/agent/key") {
      if (method === "DELETE") {
        state.key = { configured: false, last4: null, provider: null, updated_at: null };
        return route.fulfill({ status: 204, body: "" });
      }
      state.key = {
        configured: true,
        last4: "9f3a",
        provider: state.provider,
        updated_at: "2026-11-23T10:00:00Z",
      };
      return route.fulfill({ json: state.key });
    }
    if (path === "/api/agent/test-connection") {
      return route.fulfill({ json: { ok: true } });
    }
    if (path === "/api/agent/limits") {
      state.limits = body as AgentState["limits"];
      return route.fulfill({ json: state.limits });
    }
    if (path === "/api/system/status") {
      return route.fulfill({ json: { backend: { status: "online" } } });
    }
    if (path === "/api/settings/readiness") {
      return route.fulfill({
        json: { schema_version: "mytutoros.settings-readiness/v2", ok: true, summary: {}, rows: [], notices: [] },
      });
    }
    if (path.includes("llm/options")) return route.fulfill({ json: { options: [] } });
    return route.fulfill({ status: 404, json: {} });
  });

  return { state, writes };
}

test.describe("Agent settings (BYOK)", () => {
  test("reads like a settings page, keeps the key write-only, and works on mobile", async ({ page }) => {
    await mockAgent(page);
    await page.goto("/settings/agent", { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "AI agent", level: 1 })).toBeVisible();
    await expect(page.getByText("The agent is switched off right now")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Spend limits", level: 2 })).toBeVisible();
    await expect(page.getByLabel("Provider")).toHaveValue("openai");
    await page.screenshot({ path: "test-results/agent-settings-desktop.png", fullPage: true });

    await page.getByLabel(/Paste your OpenAI key/).fill(SECRET);
    await page.getByRole("button", { name: "Save key", exact: true }).click();
    await expect(page.getByText(/•••• •••• •••• 9f3a/)).toBeVisible();
    // The promise is the point: after saving, the secret is nowhere in the page.
    expect(await page.content()).not.toContain(SECRET);
    await page.screenshot({ path: "test-results/agent-settings-saved.png", fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "AI agent", level: 1 })).toBeVisible();
    await page.screenshot({ path: "test-results/agent-settings-mobile.png", fullPage: true });
  });

  test("hides the caps form from a non-admin and refuses a zero cap", async ({ page }) => {
    await mockAgent(page, { admin: false });
    await page.goto("/settings/agent", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "AI agent", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Spend limits", level: 2 })).toHaveCount(0);

    await page.unroute("**/api/**");
    await mockAgent(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByLabel("Daily spend (USD)").fill("0");
    await page.getByRole("button", { name: "Save caps" }).click();
    await expect(
      page.getByText("Enter a number greater than zero, or leave it empty to inherit."),
    ).toBeVisible();
  });
});
