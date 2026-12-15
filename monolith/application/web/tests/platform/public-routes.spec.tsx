import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PublicRouteLayout from "@/app/(public)/layout";
import SignInPage from "@/app/(public)/signin/page";
import SignUpPage from "@/app/(public)/signup/page";
import VerifyEmailRoute from "@/app/(public)/verify-email/page";
import PrivacyPolicyRoute from "@/app/(public)/privacy/page";
import TermsRoute from "@/app/(public)/terms/page";
import LicensesRoute from "@/app/(public)/licenses/page";
import { useOptionalPlatformSession } from "@/features/platform/identity/SessionProvider";
import { PRIVACY_POLICY, TERMS_OF_SERVICE } from "@/features/platform/legal/legal-content";
import { invalidateSession } from "@/shared/api/platform";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const anonymous = {
  csrf_token: "csrf",
  user: null,
  tenant: null,
  memberships: [],
  permissions: [],
};

function SessionProbe() {
  const value = useOptionalPlatformSession();
  return <span data-testid="session-probe">{value === null ? "no-session-provider" : "provider"}</span>;
}

function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  invalidateSession();
  fetchSpy = vi.fn(async () => json(anonymous));
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  cleanup();
});

function requestedPaths() {
  return fetchSpy.mock.calls.map(([input]) => String(input));
}

describe("bare public routes", () => {
  it("renders /signin inside the bare layout without the shell, session provider or a session call", async () => {
    const { container } = render(
      <PublicRouteLayout>
        <SignInPage />
        <SessionProbe />
      </PublicRouteLayout>,
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Welcome back" })).toBeInTheDocument();
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelectorAll("#platform-main")).toHaveLength(1);
    expect(container.querySelector(".mt-product")).toBeNull();
    expect(container.querySelector("header")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Account/ })).toBeNull();
    expect(screen.queryByText("Loading your workspace.")).toBeNull();
    expect(screen.getByTestId("session-probe")).toHaveTextContent("no-session-provider");
    // No gate, no retry ladder, no /auth/session read.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestedPaths().some(url => url.includes("/auth/session"))).toBe(false);
  });

  it("renders verification and the legal documents inside the bare layout with no API call", async () => {
    const view = render(
      <PublicRouteLayout>
        <VerifyEmailRoute />
      </PublicRouteLayout>,
    );
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(view.container.querySelectorAll("main")).toHaveLength(1);
    expect(view.container.querySelector("header")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    view.unmount();

    const legal = [
      { node: <PrivacyPolicyRoute />, heading: PRIVACY_POLICY.title },
      { node: <TermsRoute />, heading: TERMS_OF_SERVICE.title },
      { node: <LicensesRoute />, heading: "Third-party licences" },
    ];
    for (const item of legal) {
      const rendered = render(<PublicRouteLayout>{item.node}</PublicRouteLayout>);
      expect(
        await screen.findByRole("heading", { level: 1, name: item.heading }),
      ).toBeInTheDocument();
      expect(rendered.container.querySelectorAll("main")).toHaveLength(1);
      expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
      expect(rendered.container.querySelector(".mt-product")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
      rendered.unmount();
    }
  });

  it("renders /signup inside the bare layout and never reads /ui/context or redirects", async () => {
    const { container } = render(
      <PublicRouteLayout>
        <SignUpPage />
        <SessionProbe />
      </PublicRouteLayout>,
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Create your account" })).toBeInTheDocument();
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelector(".mt-product")).toBeNull();
    expect(screen.queryByText("Loading your workspace.")).toBeNull();
    expect(screen.getByTestId("session-probe")).toHaveTextContent("no-session-provider");

    // The sign-up screen reports its page-view funnel event through platformFetch, whose
    // mutation handshake may read the session once; the bare layout itself adds no gate call,
    // no retry ladder and no ui/context read.
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const paths = requestedPaths();
    expect(paths.filter(url => url.includes("/auth/session")).length).toBeLessThanOrEqual(1);
    expect(paths.some(url => url.includes("/ui/context"))).toBe(false);
  });
});
