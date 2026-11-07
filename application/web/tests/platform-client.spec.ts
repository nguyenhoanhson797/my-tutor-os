import { afterEach, describe, expect, it, vi } from "vitest";
import { invalidateSession, platformFetch, setSession } from "@/features/platform/api";
import { projectLearnerBlocks } from "@/features/platform/contracts";

afterEach(() => { invalidateSession(); vi.unstubAllGlobals(); });
describe("product client security", () => {
  it("binds mutations to the cookie session, tenant, revision and idempotency key", async () => {
    setSession({ user: null, tenant: { id: "tenant", name: "Personal", kind: "personal" }, memberships: [], csrf_token: "csrf" });
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);
    await platformFetch("/courses/course", { method: "PATCH", body: { title: "HTTP" }, revision: 2, idempotencyKey: "key" });
    const [path, options] = fetcher.mock.calls[0];
    expect(path).toBe("/api/v1/courses/course");
    expect(options.credentials).toBe("include");
    expect(Object.fromEntries(options.headers)).toMatchObject({ "x-csrf-token": "csrf", "x-tenant-id": "tenant", "if-match": '"2"', "idempotency-key": "key" });
  });
  it("rejects external paths before sending session headers", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(platformFetch("https://evil.example")).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not expose instructor blocks or nested answer keys in preview", () => {
    const result = projectLearnerBlocks([
      { id: "a", type: "quiz.true_false", schemaVersion: 1, data: { prompt: "HTTP?", answer: { value: true }, explanation: "Secret" } },
      { id: "b", type: "heading", schemaVersion: 1, visibility: "instructor", data: { text: "Private", level: 2 } },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].data).toEqual({ prompt: "HTTP?" });
  });
});
