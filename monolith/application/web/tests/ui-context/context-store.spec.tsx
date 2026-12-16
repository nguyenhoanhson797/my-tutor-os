import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  UiContextError,
  getUiContext,
  invalidateUiContext,
  loadUiContext,
  seedUiContext,
  subscribeUiContext,
  useUiContext,
} from "@/features/platform/ui-context";
import { uiContext } from "./fixtures";

const context = () => uiContext();

function respond(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  // 304 responses carry no body by spec, and undici enforces it.
  if (status === 304 || status === 204) return new Response(null, { status, headers });
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

beforeEach(() => {
  invalidateUiContext();
  vi.unstubAllGlobals();
});

describe("loadUiContext — one contract, cached and revalidated", () => {
  it("fetches the compiled context once and caches it", async () => {
    const fetchMock = vi.fn(async () => respond(200, context()));
    vi.stubGlobal("fetch", fetchMock);
    const first = await loadUiContext();
    const second = await loadUiContext();
    expect(first.etag).toBe("ctx-test");
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getUiContext()).toEqual(first);
  });

  it("revalidates with the ETag after the TTL and keeps the context on 304", async () => {
    const contextValue = { ...context(), ttl_seconds: 0 };
    let calls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      if (calls === 1) return respond(200, contextValue);
      const revalidating = new Headers(init?.headers).get("If-None-Match");
      expect(revalidating).toBe('"ctx-test"');
      return respond(304, "", { ETag: '"ctx-test"' });
    });
    vi.stubGlobal("fetch", fetchMock);
    const first = await loadUiContext();
    // The TTL has expired, so the plain read revalidates instead of returning cache.
    const second = await loadUiContext();
    expect(second).toBe(first);
    expect(calls).toBe(2);
  });

  it("reports a signed-out visitor through a null context, not an error payload", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respond(401, { code: "auth_required" })));
    await expect(loadUiContext()).rejects.toMatchObject({ kind: "signed-out", status: 401 });
    expect(getUiContext()).toBeNull();
  });

  it("fails unavailable on a 5xx so the shell can fail closed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respond(503, { code: "service_unavailable" })));
    await expect(loadUiContext()).rejects.toBeInstanceOf(UiContextError);
    expect(getUiContext()).toBeNull();
  });

  it("serves a bootstrap-seeded context without a second read", async () => {
    const fetchMock = vi.fn(async () => respond(200, context()));
    vi.stubGlobal("fetch", fetchMock);
    const seeded = context();
    seedUiContext(seeded);
    expect(getUiContext()).toBe(seeded);
    // The gate hook's load sees the fresh seed inside its TTL and sends nothing.
    await expect(loadUiContext()).resolves.toBe(seeded);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("notifies subscribers when a bootstrap seed lands", async () => {
    const seen: unknown[] = [];
    const unsubscribe = subscribeUiContext(() => seen.push(getUiContext()));
    seedUiContext(context());
    unsubscribe();
    expect(seen).toEqual([expect.objectContaining({ etag: "ctx-test" })]);
  });

  it("notifies subscribers when the context lands", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respond(200, context())));
    const seen: unknown[] = [];
    const unsubscribe = subscribeUiContext(() => seen.push(getUiContext()));
    await loadUiContext();
    unsubscribe();
    expect(seen.length).toBe(1);
  });
});

describe("useUiContext — the shell's read", () => {
  it("exposes the context once loaded and clears it on invalidation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => respond(200, context())));
    const { result } = renderHook(() => useUiContext());
    await waitFor(() => expect(result.current.context).not.toBeNull());
    expect(result.current.error).toBeNull();
    act(() => {
      invalidateUiContext();
    });
    await waitFor(() => expect(result.current.context).toBeNull());
  });

  it("retries through refresh after a failure", async () => {
    let ok = false;
    vi.stubGlobal("fetch", vi.fn(async () => (ok ? respond(200, context()) : respond(500, {}))));
    const { result } = renderHook(() => useUiContext());
    await waitFor(() => expect(result.current.error).not.toBeNull());
    ok = true;
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.context?.etag).toBe("ctx-test");
    expect(result.current.error).toBeNull();
  });
});
