import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { SessionView } from "@/shared/contracts/platform";
import { VerifyEmailPage } from "@/features/platform/identity/VerifyEmailPage";

// A dead or incomplete verification link is not a dead end: the page offers sign-in, or a fresh
// link for the account that is already signed in. The API issue a new token for the session user.

const fixture = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
  session: null as SessionView | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => fixture.router,
  useSearchParams: () => fixture.params,
}));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: fixture.session }),
  useOptionalPlatformSession: () => ({ session: fixture.session }),
}));

vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: vi.fn() };
});

const apiError = (status: number, code: string) =>
  new PlatformApiError(status, {
    code,
    message: "",
    details: {},
    request_id: "req-1",
  });

function sessionWith(verified: boolean): SessionView {
  return {
    user: {
      id: "user-1",
      email: "ada@example.com",
      display_name: "Ada",
      email_verified: verified,
    },
    tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
    memberships: [],
    csrf_token: "csrf",
    permissions: [],
  };
}

beforeEach(() => {
  fixture.params = new URLSearchParams();
  fixture.session = null;
  fixture.router.replace.mockReset();
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => cleanup());

it("offers sign-in when an expired link leaves a signed-out visitor with nothing", async () => {
  fixture.params = new URLSearchParams("token=old");
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(410, "verification_unavailable"));
  render(<VerifyEmailPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This link has expired or was already used.",
  );
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/signin?next=%2Fverify-email",
  );
});

it("offers sign-in when the link arrives with no token at all", () => {
  render(<VerifyEmailPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("This verification link is incomplete.");
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/signin?next=%2Fverify-email",
  );
});

it("sends a fresh link for a signed-in account whose email is not verified", async () => {
  fixture.session = sessionWith(false);
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "accepted" } as never);
  render(<VerifyEmailPage />);
  fireEvent.click(screen.getByRole("button", { name: "Resend verification email" }));
  await waitFor(() =>
    expect(platformFetch).toHaveBeenCalledWith("/auth/verification/request", {
      method: "POST",
      body: {},
    }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Verification request accepted. Check your email.",
  );
});

it("says what to do when the resend is rate limited", async () => {
  fixture.session = sessionWith(false);
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(429, "rate_limited"));
  render(<VerifyEmailPage />);
  fireEvent.click(screen.getByRole("button", { name: "Resend verification email" }));
  expect(
    await screen.findByText("Too many verification emails were requested. Wait a few minutes, then try again."),
  ).toBeInTheDocument();
});

it("does not offer a resend to an account that is already verified", () => {
  fixture.session = sessionWith(true);
  render(<VerifyEmailPage />);
  expect(screen.queryByRole("button", { name: "Resend verification email" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
});

it("moves focus to the outcome so the result is read out", async () => {
  fixture.params = new URLSearchParams("token=good");
  vi.mocked(platformFetch).mockResolvedValueOnce({} as never);
  render(<VerifyEmailPage />);
  const status = await screen.findByRole("status");
  await waitFor(() => expect(status.parentElement).toHaveFocus());
});

it("drops a rejected token from the address bar but keeps a network failure retryable", async () => {
  fixture.params = new URLSearchParams("token=spent");
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(410, "verification_unavailable"));
  render(<VerifyEmailPage />);
  await screen.findByRole("alert");
  expect(fixture.router.replace).toHaveBeenCalledWith("/verify-email");

  cleanup();
  fixture.router.replace.mockReset();
  fixture.params = new URLSearchParams("token=retry");
  vi.mocked(platformFetch).mockRejectedValueOnce(new Error("offline"));
  render(<VerifyEmailPage />);
  await screen.findByRole("alert");
  expect(fixture.router.replace).not.toHaveBeenCalled();
});
