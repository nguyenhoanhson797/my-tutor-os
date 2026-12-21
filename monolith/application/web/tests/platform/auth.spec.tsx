import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { AuthPage } from "@/features/platform/identity/AuthPage";
import { VerifyEmailPage } from "@/features/platform/identity/VerifyEmailPage";
import type { SessionView } from "@/shared/contracts/platform";
// Sign-in, sign-up and verify-email UI against a mocked product API.
// The product API is /api/v1 (see docs/implementation/UPSTREAM_CALLS.md).

const fixture = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

// The SessionProvider mock reads this so a test can put a signed-in session in.
const sessionState = vi.hoisted(() => ({ session: null as SessionView | null }));

vi.mock("next/navigation", () => ({
  useRouter: () => fixture.router,
  useSearchParams: () => fixture.params,
}));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: sessionState.session, accept: vi.fn() }),
  useOptionalPlatformSession: () => ({ session: sessionState.session, accept: vi.fn() }),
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
  fireEvent.click(screen.getByRole("checkbox", { name: /I agree to the/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /I am 18 years old or older/ }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

// Explicit mode: the widget renders through window.turnstile, so a stub answers
// with a token the way the real script's callback does.
function stubTurnstile(token: string) {
  const api = {
    render: vi.fn((_container: HTMLElement, options: { callback: (value: string) => void }) => {
      options.callback(token);
      return "widget-1";
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  window.turnstile = api;
  return api;
}

const signedInSession: SessionView = {
  user: { id: "user-1", email: "ada@example.com", display_name: "Ada", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [],
  csrf_token: "csrf",
  permissions: [],
};

beforeEach(() => {
  fixture.params = new URLSearchParams();
  fixture.router.replace.mockReset();
  sessionState.session = null;
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => {
  cleanup();
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_ENABLED;
  delete window.turnstile;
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

it("sends consent=1 from the sign-up Google button only when both required boxes are ticked", () => {
  render(<AuthPage mode="signup" />);
  const google = () => screen.getByRole("link", { name: "Continue with Google" });
  const service = () => screen.getByRole("checkbox", { name: /I agree to the/ });
  const age = () => screen.getByRole("checkbox", { name: /I am 18 years old or older/ });

  // Unticked sends no flag, so a brand-new Google account stays refused.
  expect(google()).toHaveAttribute("href", "/api/v1/auth/google/start");
  fireEvent.click(service());
  expect(google()).toHaveAttribute("href", "/api/v1/auth/google/start");
  fireEvent.click(age());
  expect(google()).toHaveAttribute("href", "/api/v1/auth/google/start?consent=1");
  fireEvent.click(service());
  expect(google()).toHaveAttribute("href", "/api/v1/auth/google/start");
});

it("keeps Google sign-in without a consent flag even after boxes would be ticked on sign-up", () => {
  const { unmount } = render(<AuthPage mode="signup" />);
  fireEvent.click(screen.getByRole("checkbox", { name: /I agree to the/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /I am 18 years old or older/ }));
  unmount();
  render(<AuthPage mode="signin" />);
  expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute(
    "href",
    "/api/v1/auth/google/start",
  );
});

it("replaces a signed-in visitor for the product instead of rendering the form", () => {
  sessionState.session = signedInSession;
  render(<AuthPage mode="signin" />);
  expect(fixture.router.replace).toHaveBeenCalledTimes(1);
  expect(fixture.router.replace).toHaveBeenCalledWith("/learn/today");
  expect(screen.queryByLabelText("Email")).toBeNull();
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
});

it("carries a safe next target through the signed-in redirect", () => {
  sessionState.session = signedInSession;
  fixture.params = new URLSearchParams("next=%2Flearn%2Fpaths");
  render(<AuthPage mode="signin" />);
  expect(fixture.router.replace).toHaveBeenCalledWith("/learn/paths");
});

it("refuses an off-site next target for a signed-in visitor", () => {
  sessionState.session = signedInSession;
  fixture.params = new URLSearchParams(`next=${encodeURIComponent("https://evil.example")}`);
  render(<AuthPage mode="signin" />);
  expect(fixture.router.replace).toHaveBeenCalledWith("/learn/today");
});

it("never loops a signed-in visitor back through /signin", () => {
  sessionState.session = signedInSession;
  fixture.params = new URLSearchParams("next=%2Fsignin");
  render(<AuthPage mode="signin" />);
  expect(fixture.router.replace).toHaveBeenCalledWith("/learn/today");
});

it("replaces a signed-in visitor away from sign-up as well", () => {
  sessionState.session = signedInSession;
  render(<AuthPage mode="signup" />);
  expect(fixture.router.replace).toHaveBeenCalledWith("/learn/today");
  expect(screen.queryByLabelText("Display name")).toBeNull();
  expect(screen.queryByLabelText("Email")).toBeNull();
});

it("keeps the signed-in redirect for a real account even with the connect intent", () => {
  sessionState.session = signedInSession;
  fixture.params = new URLSearchParams("connect=1");
  render(<AuthPage mode="signin" />);
  expect(fixture.router.replace).toHaveBeenCalledWith("/learn/today");
  expect(screen.queryByLabelText("Email")).toBeNull();
});

it("opens the form for a signed-in local owner sent by the connect intent", () => {
  sessionState.session = {
    ...signedInSession,
    user: { ...signedInSession.user, email: null, local_owner: true } as unknown as SessionView["user"],
  };
  fixture.params = new URLSearchParams("connect=1&next=%2Flearn%2Fcourses");
  render(<AuthPage mode="signin" />);
  // A deliberate connect renders the form; no redirect, and submit is live.
  expect(fixture.router.replace).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Email")).toBeInTheDocument();
  expect(screen.getByLabelText("Password")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
});

it("still shows the sign-in form for a signed-out visitor", () => {
  render(<AuthPage mode="signin" />);
  expect(fixture.router.replace).not.toHaveBeenCalled();
  expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  expect(screen.getByLabelText("Email")).toBeInTheDocument();
  expect(screen.getByLabelText("Password")).toBeInTheDocument();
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

// A rejected sign-in is the one place `unauthenticated` means wrong credentials, so it must
// show the catalog sentence rather than the API's English text. Every other code keeps
// falling back to the server's own message, which is what the second half pins: the mapping
// belongs to the sign-in call site, not to every 4xx.
it("shows the catalog copy for a rejected sign-in and leaves other failures on the server message", async () => {
  const serverRefusal = new PlatformApiError(401, {
    code: "unauthenticated",
    message: "Invalid email or password",
    details: {},
    request_id: "req-1",
  });
  vi.mocked(platformFetch).mockRejectedValueOnce(serverRefusal);
  const first = render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const refusal = await screen.findByRole("alert");
  // The catalog key ends in a full stop; the server sentence does not, so this is exactly
  // the translated copy rather than the API text passing through.
  expect(refusal.textContent).toBe("Invalid email or password.");
  first.unmount();

  const validationFailure = new PlatformApiError(422, {
    code: "validation_error",
    message: "Check the address you entered.",
    details: {},
    request_id: "req-2",
  });
  vi.mocked(platformFetch).mockRejectedValueOnce(validationFailure);
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const failure = await screen.findByRole("alert");
  // Unknown codes keep the server message, not the sign-in sentence.
  expect(failure.textContent).toBe("Check the address you entered.");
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
  // Enabled but unconfigured: no key means no widget and no fallback key.
  process.env.NEXT_PUBLIC_TURNSTILE_ENABLED = "true";
  const turnstile = stubTurnstile("turnstile-token");
  vi.mocked(platformFetch).mockResolvedValueOnce({ csrf_token: "csrf", user: null, tenant: null } as never);
  render(<AuthPage mode="signup" />);
  expect(turnstile.render).not.toHaveBeenCalled();
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(platformFetch).toHaveBeenCalled());
  const [, options] = vi.mocked(platformFetch).mock.calls[0];
  expect(options?.body).not.toHaveProperty("challenge_token");
});

it("keeps the Turnstile widget and challenge token off while the flag is off, even with a site key", async () => {
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site-key-123";
  // NEXT_PUBLIC_TURNSTILE_ENABLED stays unset: off is the default.
  const turnstile = stubTurnstile("turnstile-token");
  vi.mocked(platformFetch).mockResolvedValueOnce({ csrf_token: "csrf", user: null, tenant: null } as never);
  render(<AuthPage mode="signup" />);
  expect(turnstile.render).not.toHaveBeenCalled();

  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(platformFetch).toHaveBeenCalled());
  const [, options] = vi.mocked(platformFetch).mock.calls[0];
  expect(options?.body).not.toHaveProperty("challenge_token");
});

it("renders the Turnstile widget with the site key and sends the token on sign-up", async () => {
  process.env.NEXT_PUBLIC_TURNSTILE_ENABLED = "true";
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site-key-123";
  const turnstile = stubTurnstile("turnstile-token");
  vi.mocked(platformFetch).mockResolvedValueOnce({ csrf_token: "csrf", user: null, tenant: null } as never);
  render(<AuthPage mode="signup" />);
  expect(turnstile.render).toHaveBeenCalledWith(
    expect.any(HTMLElement),
    expect.objectContaining({ sitekey: "site-key-123" }),
  );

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
