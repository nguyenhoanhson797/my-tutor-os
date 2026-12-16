import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { SessionView } from "@/shared/contracts/platform";

// Only the session endpoint may mark the visitor signed out. 0.0.8: a single
// refused settings request invalidated the module session and ProductAppShell's
// guard bounced the person to /signin?next=%2Fsettings; a retry then worked.
// These tests drive the real module with a stubbed fetch, isolated per test
// because the session lives in module state.

const session: SessionView = {
  user: { id: "user-1", email: "ada@example.com", display_name: "Ada", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [],
  csrf_token: "csrf",
  permissions: [],
};

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

let fetchMock: ReturnType<typeof vi.fn>;

async function freshModule() {
  vi.resetModules();
  const platform = await import("@/shared/api/platform");
  const bootstrap = await import("@/shared/api/bootstrap");
  return { ...platform, ...bootstrap };
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps the session when a child endpoint answers 401", async () => {
  const api = await freshModule();
  api.setSession(session);
  fetchMock.mockResolvedValueOnce(json({ code: "settings_unavailable", message: "" }, 401));
  const failure = api.platformFetch("/settings/profile");
  await expect(failure).rejects.toBeInstanceOf(api.PlatformApiError);
  await expect(failure).rejects.toMatchObject({ status: 401 });
  expect(api.getSession()?.user?.id).toBe("user-1");
});

it("keeps the session when a conditional read answers 401", async () => {
  const api = await freshModule();
  api.setSession(session);
  fetchMock.mockResolvedValueOnce(json({ code: "catalog_unavailable", message: "" }, 401));
  const failure = api.platformFetchConditional("/courses", '"r1"');
  await expect(failure).rejects.toBeInstanceOf(api.PlatformApiError);
  await expect(failure).rejects.toMatchObject({ status: 401 });
  expect(api.getSession()?.user?.id).toBe("user-1");
});

it("keeps the session when an event stream answers 401", async () => {
  const api = await freshModule();
  api.setSession(session);
  fetchMock.mockResolvedValueOnce(json({ code: "stream_unavailable", message: "" }, 401));
  const failure = api.openEventStream("/events");
  await expect(failure).rejects.toBeInstanceOf(api.PlatformApiError);
  await expect(failure).rejects.toMatchObject({ status: 401 });
  expect(api.getSession()?.user?.id).toBe("user-1");
});

it("keeps the painted session while a forced read is in flight", async () => {
  const api = await freshModule();
  api.setSession(session);
  let release: (response: Response) => void = () => undefined;
  fetchMock.mockReturnValueOnce(
    new Promise<Response>(resolve => {
      release = resolve;
    }),
  );
  const read = api.loadSession(true);
  // A route-group change remounts the shell and forces this read. The gate must
  // not see one signed-out frame while the request is still in flight.
  expect(api.getSession()?.user?.id).toBe("user-1");
  release(json(session));
  await expect(read).resolves.toMatchObject({ user: { id: "user-1" } });
});

it("answers the gate in one bootstrap read and paints its session", async () => {
  const api = await freshModule();
  const context = { etag: "ctx-1", ttl_seconds: 30 };
  fetchMock.mockResolvedValueOnce(json({ session, context }));
  const boot = await api.loadBootstrap();
  expect(boot.session).toEqual(session);
  expect(boot.context).toEqual(context);
  // The painted session is the module session every later read rides on.
  expect(api.getSession()?.user?.id).toBe("user-1");
  const [url] = fetchMock.mock.calls[0];
  expect(String(url)).toContain("/ui/bootstrap");
});

it("surfaces a missing bootstrap route as 404 so callers can fall back", async () => {
  const api = await freshModule();
  fetchMock.mockResolvedValueOnce(json({ code: "not_found", message: "" }, 404));
  const failure = api.loadBootstrap();
  await expect(failure).rejects.toBeInstanceOf(api.PlatformApiError);
  await expect(failure).rejects.toMatchObject({ status: 404 });
  expect(api.bootstrapUnavailable(new api.PlatformApiError(404, { code: "not_found", message: "", details: {}, request_id: "" }))).toBe(true);
  expect(api.bootstrapUnavailable(new api.PlatformApiError(500, { code: "service_unavailable", message: "", details: {}, request_id: "" }))).toBe(false);
});

it("refuses a bootstrap body that is not a session view", async () => {
  const api = await freshModule();
  fetchMock.mockResolvedValueOnce(json({ items: [] }));
  await expect(api.loadBootstrap()).rejects.toMatchObject({ status: 502 });
  expect(api.getSession()).toBeNull();
});

it("marks the visitor signed out when the bootstrap endpoint itself answers 401", async () => {
  const api = await freshModule();
  api.setSession(session);
  fetchMock.mockResolvedValueOnce(json({ code: "unauthenticated", message: "" }, 401));
  await expect(api.loadBootstrap()).rejects.toMatchObject({ status: 401 });
  expect(api.getSession()).toBeNull();
});

it("never strands a stale bootstrap promise after the session is replaced", async () => {
  const api = await freshModule();
  let release: (response: Response) => void = () => undefined;
  fetchMock.mockReturnValueOnce(
    new Promise<Response>(resolve => {
      release = resolve;
    }),
  );
  const first = api.loadBootstrap();
  // A focus recheck (or a legacy read) replacing the session mid-flight bumps
  // the generation; the in-flight bootstrap must not become the answer every
  // later caller replays.
  api.setSession({ ...session, csrf_token: "newer-token" });
  release(json({ session, context: null }));
  await first;
  fetchMock.mockResolvedValueOnce(json({ session: { ...session, csrf_token: "newer-token" }, context: null }));
  const second = await api.loadBootstrap();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(second.session.csrf_token).toBe("newer-token");
});

it("marks the visitor signed out when the session endpoint itself answers 401", async () => {
  const api = await freshModule();
  api.setSession(session);
  fetchMock.mockResolvedValueOnce(json({ code: "unauthorized", message: "" }, 401));
  // The focus recheck and sign-out flow force the session read; a 401 from it
  // is the one answer that ends the session.
  const failure = api.loadSession(true);
  await expect(failure).rejects.toBeInstanceOf(api.PlatformApiError);
  await expect(failure).rejects.toMatchObject({ status: 401 });
  expect(api.getSession()).toBeNull();
});
