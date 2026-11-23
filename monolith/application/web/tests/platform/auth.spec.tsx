import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { AuthPage } from "@/features/platform/identity/AuthPage";
import { VerifyEmailPage } from "@/features/platform/identity/VerifyEmailPage";

// Sign-in, sign-up and verify-email UI against a mocked product API.
// The product API is /api/v1 (see docs/implementation/UPSTREAM_CALLS.md).

const fixture = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => fixture.router,
  useSearchParams: () => fixture.params,
}));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: null, accept: vi.fn() }),
}));

vi.mock("@/shared/api/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return {
    ...actual,
    platformFetch: vi.fn(),
    loadSession: vi.fn(async () => ({ csrf_token: "csrf", user: null, tenant: null })),
  };
});

const apiError = (status: number, code: string, details: Record<string, unknown> = {}) =>
  new PlatformApiError(status, { code, message: "", details, request_id: "req-1" });

function fillSignIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

function fillSignUp() {
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Ada" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /agree to our/ }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

beforeEach(() => {
  fixture.params = new URLSearchParams();
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => {
  cleanup();
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
});

it("links the Google button to the product sign-in start route on both pages", () => {
  const { unmount } = render(<AuthPage mode="signin" />);
  expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute(
    "href",
    "/api/v1/auth/google/start",
  );
  unmount();
  render(<AuthPage mode="signup" />);
  expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute(
    "href",
    "/api/v1/auth/google/start",
  );
});

it("shows the account-link refusal when a Google sign-in cannot link to an unverified account", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(409, "account_link_required"));
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/password account that is not verified/);
});

it("shows the security-check failure with a retry prompt", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(403, "challenge_failed"));
  render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/security check did not pass/);
});

it("shows the rate limit with the retry time in minutes", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(429, "rate_limited", { retry_after_seconds: 600 }));
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again in 10 minutes.");
});

it("shows a generic rate limit message when the retry time is unknown", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(429, "rate_limited"));
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts. Try again later.");
});

it("shows the verification gate message for an unverified account", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(403, "email_not_verified"));
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Verify your email address/);
});

it("shows the account-link refusal that Google sends back in the error query", () => {
  fixture.params = new URLSearchParams("error=account_link_required");
  render(<AuthPage mode="signin" />);
  expect(screen.getByRole("alert")).toHaveTextContent(/password account that is not verified/);
});

it("renders no Turnstile widget and sends no challenge token when the site key is unset", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({ csrf_token: "csrf", user: null, tenant: null } as never);
  const { container } = render(<AuthPage mode="signup" />);
  expect(container.querySelector(".cf-turnstile")).toBeNull();
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(platformFetch).toHaveBeenCalled());
  const [, options] = vi.mocked(platformFetch).mock.calls[0];
  expect(options?.body).not.toHaveProperty("challenge_token");
});

it("renders the Turnstile widget with the site key and sends the token on sign-up", async () => {
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site-key-123";
  vi.mocked(platformFetch).mockResolvedValueOnce({ csrf_token: "csrf", user: null, tenant: null } as never);
  const { container } = render(<AuthPage mode="signup" />);
  const widget = container.querySelector(".cf-turnstile");
  expect(widget).not.toBeNull();
  expect(widget).toHaveAttribute("data-sitekey", "site-key-123");

  // Turnstile adds its response as a hidden field inside the widget's form.
  const form = screen.getByRole("button", { name: "Create account" }).closest("form")!;
  const token = document.createElement("input");
  token.type = "hidden";
  token.name = "cf-turnstile-response";
  token.value = "turnstile-token";
  form.appendChild(token);

  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(platformFetch).toHaveBeenCalled());
  const [path, options] = vi.mocked(platformFetch).mock.calls[0];
  expect(path).toBe("/auth/signup");
  expect(options?.body).toMatchObject({ challenge_token: "turnstile-token" });
});

it("confirms the verification token from the link and reports success", async () => {
  fixture.params = new URLSearchParams("token=verify-me");
  vi.mocked(platformFetch).mockResolvedValueOnce({} as never);
  render(<VerifyEmailPage />);
  expect(await screen.findByRole("status")).toHaveTextContent("Your email is verified");
  expect(platformFetch).toHaveBeenCalledWith("/auth/verification/confirm", {
    method: "POST",
    body: { token: "verify-me" },
  });
});

it("replaces the verification URL after success so the token leaves the address bar", async () => {
  fixture.params = new URLSearchParams("token=verify-scrub");
  fixture.router.replace.mockReset();
  vi.mocked(platformFetch).mockResolvedValueOnce({} as never);
  render(<VerifyEmailPage />);
  await screen.findByRole("status");
  expect(fixture.router.replace).toHaveBeenCalledWith("/verify-email");
});

it("asks for the link again when the verification token is missing, without calling the API", () => {
  render(<VerifyEmailPage />);
  expect(screen.getByRole("alert")).toHaveTextContent("This verification link is incomplete.");
  expect(platformFetch).not.toHaveBeenCalled();
});

it("reports an expired or reused verification link", async () => {
  fixture.params = new URLSearchParams("token=old");
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(410, "verification_unavailable"));
  render(<VerifyEmailPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("This link has expired or was already used.");
});
