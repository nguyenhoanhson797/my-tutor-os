import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AuthPage } from "@/features/platform/identity/AuthPage";

// Sign-in and sign-up use the MyTutorOS centered card. Behavior and error copy
// are covered by tests/platform/auth.spec.tsx.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: null, accept: vi.fn() }),
  useOptionalPlatformSession: () => ({ session: null, accept: vi.fn() }),
}));

vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return {
    ...actual,
    platformFetch: vi.fn(),
    loadSession: vi.fn(async () => ({ csrf_token: "csrf", user: null, tenant: null })),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

it("shows the MyTutorOS logo and a level-one heading in the sign-in card", () => {
  render(<AuthPage mode="signin" />);
  expect(screen.getByRole("img", { name: "MyTutorOS" })).toHaveAttribute("src", "/brand/color-full.svg");
  expect(screen.getByRole("heading", { level: 1, name: "Welcome back" })).toBeInTheDocument();
});

it("drops the marketing side panel from sign-in", () => {
  render(<AuthPage mode="signin" />);
  expect(screen.queryByText("A PLACE TO KEEP LEARNING")).not.toBeInTheDocument();
});

it("keeps Google sign-in as a link to the product start route", () => {
  render(<AuthPage mode="signin" />);
  expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", "/api/v1/auth/google/start");
});
