import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { platformFetch } from "@/shared/api/platform";
import type { SessionView } from "@/shared/contracts/platform";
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
  user: { id: "user-1", email: "ada@example.com", display_name: "Ada", email_verified: false },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [],
  csrf_token: "csrf",
  permissions: [],
};

function fillSignUp() {
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Ada" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /I agree to the/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /I am 16 years old or older/ }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

function fillSignIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse battery" } });
}

beforeEach(() => {
  window.sessionStorage.clear();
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

// The card swaps purpose in place. Focus follows the heading so a screen reader is not left on a
// control that was removed, and the error paragraph is tied to the form it belongs to.
it("moves focus to the heading when the check-email state replaces the form", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  const heading = await screen.findByRole("heading", { name: "Check your email" });
  // The heading mounts in the same commit that swaps the form out; the focus
  // effect runs after that commit, so wait for it instead of asserting in the
  // findBy tick (item 424: this raced under full-suite load in CI).
  await waitFor(() => expect(heading).toHaveFocus());
});

it("moves focus to the heading when recovery replaces the sign-in form", async () => {
  render(<AuthPage mode="signin" />);
  fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
  const heading = screen.getByRole("heading", { name: "Recover your account" });
  await waitFor(() => expect(heading).toHaveFocus());
});

it("describes the submit control with the error a failed request shows", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(new Error("nope"));
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveAttribute("id", "auth-error");
  expect(screen.getByRole("button", { name: "Sign in" })).toHaveAttribute(
    "aria-describedby",
    "auth-error",
  );
});

it("accepts the session returned by sign-in", async () => {  vi.mocked(platformFetch).mockResolvedValueOnce(signedIn);
  render(<AuthPage mode="signin" />);
  fillSignIn();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(spies.accept).toHaveBeenCalledWith(signedIn));
  expect(platformFetch).toHaveBeenCalledWith("/auth/login", expect.objectContaining({ method: "POST" }));
});

// The failure this pins: a future change that signs the user in right after sign-up would turn the
// sign-up form into an account-existence oracle (success for a new address, 401 for an existing one).
// The server answers a new and an existing address with the same check_email body, so one mock covers both.
it("makes exactly one request, POST /auth/signup, whether or not the address is registered", async () => {
  vi.mocked(platformFetch).mockResolvedValue({ status: "check_email", csrf_token: "csrf" } as never);
  render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Check your email" });
  expect(vi.mocked(platformFetch).mock.calls.map(([path]) => path)).toEqual(["/auth/signup"]);
});

it("opens the sign-in form with the signup email filled, the password empty and focused", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  const signup = render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Check your email" });
  signup.unmount();

  render(<AuthPage mode="signin" />);
  expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
  expect(screen.getByLabelText("Password")).toHaveValue("");
  expect(screen.getByLabelText("Password")).toHaveFocus();
});

it("hands the email over once, and never the password", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({ status: "check_email", csrf_token: "csrf" } as never);
  const signup = render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: "Check your email" });
  signup.unmount();
  expect(JSON.stringify({ ...window.sessionStorage })).not.toContain("correct horse battery");

  const first = render(<AuthPage mode="signin" />);
  expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
  first.unmount();
  render(<AuthPage mode="signin" />);
  expect(screen.getByLabelText("Email")).toHaveValue("");
});

it("does not remember an email when sign-up fails", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(new Error("nope"));
  const signup = render(<AuthPage mode="signup" />);
  fillSignUp();
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("alert");
  signup.unmount();
  render(<AuthPage mode="signin" />);
  expect(screen.getByLabelText("Email")).toHaveValue("");
});
