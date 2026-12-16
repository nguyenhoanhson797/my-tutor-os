import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { invalidateSession } from "@/shared/api/platform";

// Verification and invitation links are opened by signed-out visitors. Their own pages must
// render, not the shell's "Sign in to open your courses" gate.
const state = vi.hoisted(() => ({ pathname: "/verify-email", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ replace: state.replace, push: vi.fn() }),
}));
vi.mock("@/context/AppShellContext", () => ({ useAppShell: () => ({ theme: "snow", setTheme: vi.fn() }) }));

beforeEach(() => {
  state.replace.mockClear();
  invalidateSession();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const sessionView = { csrf_token: "csrf", user: null, tenant: null, memberships: [], permissions: [] };
      // The shell gate reads the bootstrap aggregate first; a signed-out
      // answer carries the same session view with no context.
      const body = String(input).includes("/api/v1/ui/bootstrap")
        ? { session: sessionView, context: null }
        : sessionView;
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
});

afterEach(() => cleanup());

it("renders the verification page for a signed-out visitor instead of the sign-in gate", async () => {
  state.pathname = "/verify-email";
  render(<ProductAppShell><h1>Verify page</h1></ProductAppShell>);
  expect(await screen.findByText("Verify page")).toBeInTheDocument();
  expect(state.replace).not.toHaveBeenCalled();
});

it("renders an invitation page for a signed-out visitor instead of the sign-in gate", async () => {
  state.pathname = "/invites/abc123";
  render(<ProductAppShell><h1>Invite page</h1></ProductAppShell>);
  expect(await screen.findByText("Invite page")).toBeInTheDocument();
  expect(state.replace).not.toHaveBeenCalled();
});

it("sends a signed-out visitor on a protected page to sign in and back to that page", async () => {
  state.pathname = "/learn";
  render(<ProductAppShell><h1>Learner page</h1></ProductAppShell>);
  await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/signin?next=%2Flearn"));
  expect(screen.queryByText("Learner page")).not.toBeInTheDocument();
});
