import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  AGENT_MODES_ENDPOINTS,
  agentModesErrorKind,
  agentModesFieldErrors,
  agentModelPath,
  agentPath,
  createAgentModesApi,
  modeBindingPath,
  modePath,
} from "@/lib/agent-modes";
import { PlatformApiError, setSession } from "@/shared/api/platform";
import type { SessionView } from "@/shared/api/platform";

/**
 * The modes client's own contract: the route strings it builds, the mapping
 * from the server's refusals to the kinds the section renders, and the source
 * rule that no key material can travel through this module.
 *
 * The last test reads the source rather than the compiled module on purpose: a
 * type cannot promise that nobody adds an `api_key` field or logs a request
 * body later, so the shape is pinned here by text.
 *
 * This file is named `.test.ts` (not `.spec.ts`) so `npm run test:node`
 * compiles and runs it: the vitest suite only collects `*.spec.*`.
 */

function apiError(status: number, code: string, details: Record<string, unknown> = {}) {
  return new PlatformApiError(status, { code, message: "refused", details, request_id: "" });
}

test("agent-modes client: the route strings are the router's own paths", () => {
  assert.equal(AGENT_MODES_ENDPOINTS.modes, "/agent/modes");
  assert.equal(AGENT_MODES_ENDPOINTS.default, "/agent/default");
  assert.equal(AGENT_MODES_ENDPOINTS.agents, "/agent/agents");

  assert.equal(modePath("chat"), "/agent/modes/chat");
  assert.equal(modeBindingPath("teach"), "/agent/modes/teach/binding");
  assert.equal(agentPath("lesson-critic"), "/agent/agents/lesson-critic");
  assert.equal(agentModelPath("lesson-critic"), "/agent/agents/lesson-critic/model");

  // A slug is one path segment: it is encoded, so a name cannot move the request.
  assert.equal(agentModelPath("a/b"), "/agent/agents/a%2Fb/model");
  assert.equal(modeBindingPath("a b"), "/agent/modes/a%20b/binding");
});

test("agent-modes client: each method calls its route with its verb and no query", async () => {
  // Writes need a session handshake before platformFetch will send them.
  setSession({ tenant: { id: "tenant-1" }, csrf_token: "csrf" } as unknown as SessionView);
  const calls: { url: string; method: string; body: unknown }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: String(init?.method ?? "GET"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(JSON.stringify({ modes: [], agents: [], binding: null }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const api = createAgentModesApi();
    await api.loadModes();
    await api.loadDefault();
    await api.loadAgents();
    await api.patchMode("chat", { guideline: "Be brief." });
    await api.clearModeBinding("chat");
    await api.saveDefault({ provider_id: "p", model: "m" });
    await api.setAgentEnabled("researcher", false);
    await api.setAgentModel("researcher", { provider_id: "p", model: "m" });
    await api.clearAgentModel("researcher");

    assert.deepEqual(
      calls.map((call) => `${call.method} ${call.url}`),
      [
        "GET /api/v1/agent/modes",
        "GET /api/v1/agent/default",
        "GET /api/v1/agent/agents",
        "PATCH /api/v1/agent/modes/chat",
        "DELETE /api/v1/agent/modes/chat/binding",
        "PUT /api/v1/agent/default",
        "PATCH /api/v1/agent/agents/researcher",
        "PUT /api/v1/agent/agents/researcher/model",
        "DELETE /api/v1/agent/agents/researcher/model",
      ],
    );

    // The bodies with a fixed shape carry only the fields the route accepts.
    assert.deepEqual(calls[3].body, { guideline: "Be brief." });
    assert.deepEqual(calls[6].body, { enabled: false });
    assert.deepEqual(calls[7].body, { provider_id: "p", model: "m" });
  } finally {
    globalThis.fetch = original;
  }
});

test("agent-modes client: a 404 is the deployment flag, never a missing row", () => {
  assert.equal(agentModesErrorKind(apiError(404, "not_found")), "flag_off");
  // The code alone carries the same meaning when a proxy restates the status.
  assert.equal(agentModesErrorKind(apiError(400, "not_found")), "flag_off");
  assert.equal(agentModesErrorKind(apiError(422, "validation_error")), "invalid");
  assert.equal(agentModesErrorKind(apiError(503, "provider_unavailable")), "unavailable");
  assert.equal(agentModesErrorKind(apiError(429, "rate_limited")), "rate_limited");
  assert.equal(agentModesErrorKind(new Error("boom")), "unknown");
  assert.equal(agentModesErrorKind(apiError(500, "service_unavailable")), "unknown");
});

test("agent-modes client: a 422 maps details.fields to machine reasons", () => {
  const refused = apiError(422, "validation_error", {
    fields: { provider_id: "key_missing", model: "model_disabled" },
  });
  assert.deepEqual(agentModesFieldErrors(refused), {
    provider_id: "key_missing",
    model: "model_disabled",
  });

  // A non-string value is a reason the screen cannot show: it reads as invalid.
  assert.deepEqual(
    agentModesFieldErrors(apiError(422, "validation_error", { fields: { enabled: true } })),
    { enabled: "invalid" },
  );
  // Only a 422 carries field reasons; anything else is empty.
  assert.deepEqual(agentModesFieldErrors(apiError(404, "not_found")), {});
  assert.deepEqual(agentModesFieldErrors(new Error("boom")), {});
});

test("agent-modes client: no key material can travel through this module", () => {
  const source = fs.readFileSync(path.join(process.cwd(), "lib", "agent-modes.ts"), "utf8");

  // No key field, no key route, no key-shaped body.
  assert.doesNotMatch(source, /api[_-]?key/i);
  assert.doesNotMatch(source, /key_ciphertext/);
  assert.doesNotMatch(source, /key_last4/);
  assert.doesNotMatch(source, /Authorization/i);
  // Nothing here logs: a request body in the console is how a secret gets out.
  assert.doesNotMatch(source, /console\.(log|warn|error|info|debug)/);
  // No export route anywhere in the client: the read-only AGENT.md view renders
  // the list's own source_text, so the dependency is gone rather than unused.
  assert.doesNotMatch(source, /\/export/);
  assert.doesNotMatch(source, /exportAgent/);
  // The write shapes name a provider id and a model, never a credential.
  assert.match(source, /provider_id/);
  assert.match(source, /model/);
});
