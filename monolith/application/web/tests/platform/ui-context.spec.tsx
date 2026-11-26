import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { invalidateUiContext, useUiContext } from "@/features/platform/ui-context";
import { uiContext } from "@/tests/ui-context/fixtures";

/**
 * Regression: the shell fetches /ui/context on /signin while signed out and gets a
 * 401. After sign-in the page moves with router.replace, so the shell never
 * remounts; before the store re-read on invalidation the gate kept the stale
 * "signed-out" error and showed "Your session has ended" until a full reload.
 */

let contextStatus = 401;

beforeEach(() => {
  contextStatus = 401;
  invalidateUiContext();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/ui/context")) {
        if (contextStatus !== 200) {
          return new Response(JSON.stringify({ code: "unauthenticated" }), {
            status: contextStatus,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify(uiContext()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 404 });
    }),
  );
});

describe("ui-context across an auth change", () => {
  it("drops the signed-out error on invalidation and re-reads by itself", async () => {
    const { result } = renderHook(() => useUiContext());
    await waitFor(() => expect(result.current.error?.kind).toBe("signed-out"));
    expect(result.current.context).toBeNull();

    // The shell's sign-in path invalidates the store once the login has landed.
    // The stale 401 must stop counting immediately, and the hook must ask again
    // without any help from the caller.
    contextStatus = 200;
    act(() => {
      invalidateUiContext();
    });
    expect(result.current.error).toBeNull();

    await waitFor(() => expect(result.current.context?.tenant.id).toBe("tenant-1"));
    expect(result.current.error).toBeNull();
  });
});
