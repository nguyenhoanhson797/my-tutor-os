import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/features/platform/api";
import { CourseInvites } from "@/features/platform/sharing/invites/CourseInvites";
import { InviteAcceptPage } from "@/features/platform/sharing/invites/InviteAcceptPage";

// Invite UI against a mocked product API. Creating an invite and accepting one
// both require a verified account. The server enforces that; the UI shows the result.

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/features/platform/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/platform/api")>();
  return { ...actual, platformFetch: vi.fn() };
});

// A verified account, so the invite controls are enabled. Unverified cases are in verification.spec.tsx.
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({
    session: { user: { id: "user-1", email: "ada@example.test", display_name: "Ada", email_verified: true }, tenant: { id: "tenant-1", name: "Personal", kind: "personal" }, memberships: [], csrf_token: "csrf", permissions: [] },
    loading: false,
    error: null,
    refresh: vi.fn(),
    accept: vi.fn(),
  }),
}));

const apiError = (status: number, code: string, details: Record<string, unknown> = {}) =>
  new PlatformApiError(status, { code, message: "", details, request_id: "req-1" });

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
  router.replace.mockReset();
});

afterEach(() => cleanup());

it("sends an invitation for a course by email and confirms it", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({} as never);
  render(<CourseInvites courseId="course-1" />);
  fireEvent.change(screen.getByLabelText("Invite by email"), { target: { value: "bob@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Invitation sent to bob@example.com.");
  expect(platformFetch).toHaveBeenCalledWith("/courses/course-1/invites", {
    method: "POST",
    body: { email: "bob@example.com", actions: ["course.read", "release.read"] },
  });
});

it("shows the verification gate when the creator has not verified the email", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(403, "email_not_verified"));
  render(<CourseInvites courseId="course-1" />);
  fireEvent.change(screen.getByLabelText("Invite by email"), { target: { value: "bob@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Verify your email address");
});

it("reports the invite limit in hours when the retry time is a day", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(429, "rate_limited", { retry_after_seconds: 86400 }));
  render(<CourseInvites courseId="course-1" />);
  fireEvent.change(screen.getByLabelText("Invite by email"), { target: { value: "bob@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again in 24 hours.");
});

it("does not accept an invitation until the invited account presses accept", () => {
  render(<InviteAcceptPage token="tok-1" />);
  expect(platformFetch).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Accept invitation" })).toBeEnabled();
});

it("accepts the invitation with the token and confirms access", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({} as never);
  render(<InviteAcceptPage token="tok-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
  expect(await screen.findByRole("status")).toHaveTextContent("You now have access to this course.");
  expect(platformFetch).toHaveBeenCalledWith("/invites/tok-1/accept", { method: "POST" });
});

it("replaces the invitation URL after accepting so the token leaves the address bar", async () => {
  vi.mocked(platformFetch).mockResolvedValueOnce({} as never);
  render(<InviteAcceptPage token="tok-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
  await screen.findByRole("status");
  expect(router.replace).toHaveBeenCalledWith("/learn/today");
});

it("explains an email mismatch and does not grant access", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(403, "invite_email_mismatch"));
  render(<InviteAcceptPage token="tok-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("sent to a different email address");
  expect(screen.queryByRole("status")).toBeNull();
});

it("explains an expired, reused or revoked invitation", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(410, "invite_unavailable"));
  render(<InviteAcceptPage token="tok-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This invitation has expired, was already used, or was revoked.",
  );
});

it("sends a signed-out visitor to sign in without copying the invitation token into next", async () => {
  vi.mocked(platformFetch).mockRejectedValueOnce(apiError(401, "unauthenticated"));
  render(<InviteAcceptPage token="tok-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
  const link = await screen.findByRole("link", { name: "Sign in to accept" });
  expect(link).toHaveAttribute("href", "/signin");
  expect(link.getAttribute("href")).not.toContain("tok-1");
});
