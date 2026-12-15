import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AuthPage } from "@/features/platform/identity/AuthPage";
import { platformFetch } from "@/shared/api/platform";
import type { SessionView } from "@/shared/contracts/platform";

// Sign-in and sign-up must carry a requested product page through the whole flow,
// including the check-email step where sign-in is only a link.

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => nav.params,
}));
const spies = vi.hoisted(() => ({ accept: vi.fn() }));
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: null, accept: spies.accept }),
  useOptionalPlatformSession: () => ({ session: null, accept: spies.accept }),
}));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return {
    ...actual,
    platformFetch: vi.fn(),
    loadSession: vi.fn(async () => ({ csrf_token: "csrf", user: null, tenant: null })),
  };
});

const signedIn: SessionView = {
  user: { id: "user-1", email: "ada@example.com", display_name: "Ada", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [],
  csrf_token: "csrf",
  permissions: [],
};

function fillSignIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

function fillSignUp() {
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Ada" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /I agree to the/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /I am 16 years old or older/ }));
  fillSignIn();
}

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.replace.mockReset();
  spies.accept.mockReset();
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => cleanup());

it("signs in and lands on the requested product page", async () => {
  nav.params = new URLSearchParams("next=%2Fcourses%2Fl1");
  vi.mocked(platformFetch).mockResolvedValueOnce(signedIn);
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/courses/l1"));
});

it("signs in and lands on the requested Discover query", async () => {
  nav.params = new URLSearchParams(`next=${encodeURIComponent("/discover?topic[]=Mathematics")}`);
  vi.mocked(platformFetch).mockResolvedValueOnce(signedIn);
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/discover?topic[]=Mathematics"));
});

it("refuses a dot-segment next target instead of normalizing into admin", async () => {
  nav.params = new URLSearchParams("next=%2Fdiscover%2F..%2Fadmin%2Fusers");
  vi.mocked(platformFetch).mockResolvedValueOnce(signedIn);
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/learn/today"));
});

it("carries next through the check-email sign-in link", async () => {
  nav.params = new URLSearchParams("next=%2Fcourses%2Fl1");
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `/signin?next=${encodeURIComponent("/courses/l1")}`,
  );
});

it("sanitizes next on the check-email sign-in link", async () => {
  nav.params = new URLSearchParams("next=%2Fdiscover%2F..%2Fadmin%2Fusers");
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `/signin?next=${encodeURIComponent("/learn/today")}`,
  );
});
