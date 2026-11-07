import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { platformFetch } from "@/features/platform/api";
import type { SessionView } from "@/features/platform/contracts";
import { AuthPage } from "@/features/platform/identity/AuthPage";

// Sign-up never signs the user in. The API answers with the same body for new and
// existing addresses, so the screen must not reveal which case happened.
// Sign-in still accepts the session returned by login.

const spies = vi.hoisted(() => ({ accept: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: null, accept: spies.accept }),
}));
vi.mock("@/features/platform/api", async importOriginal => {
  const actual = await importOriginal<typeof import("@/features/platform/api")>();
  return {
    ...actual,
    platformFetch: vi.fn(),
    loadSession: vi.fn(async () => ({ csrf_token: "csrf", user: null, tenant: null })),
  };
});

const signedIn: SessionView = {
  user: { id: "user-1", email: "ada@example.com", display_name: "Ada", email_verified: false },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [],
  csrf_token: "csrf",
  permissions: [],
};

function fillSignUp() {
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Ada" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

function fillSignIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
  spies.accept.mockReset();
});

afterEach(() => cleanup());

it("shows Check your email after sign-up and does not sign the user in", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
  expect(screen.getByText("You can sign in now and verify your email later.", { exact: false })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
  expect(spies.accept).not.toHaveBeenCalled();
});

it("shows the same message whether or not the address already has an account", async () => {
  // The API returns the same body for new and existing addresses.
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  const first = render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Check your email" });
  const firstText = first.container.textContent;
  first.unmount();

  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  const second = render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Check your email" });
  expect(second.container.textContent).toBe(firstText);
  expect(second.container.textContent).not.toMatch(/already|exists|registered|taken/i);
});

it("hides the sign-up form once the check-email screen is shown", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Check your email" });
  expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument();
});

it("accepts the session returned by sign-in", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce(signedIn);
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(spies.accept).toHaveBeenCalledWith(signedIn));
  expect(platformFetch).toHaveBeenCalledWith("/auth/login", expect.objectContaining({ method: "POST" }));
});
