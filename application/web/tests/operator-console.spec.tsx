import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { OperatorConsole } from "@/features/operator/OperatorConsole";

initI18n("en");

const auth = vi.hoisted(() => ({ session: null as null | Record<string, unknown> }));
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({
    session: auth.session,
    loading: false,
    error: null,
    errorStatus: null,
    refresh: vi.fn(),
    accept: vi.fn(),
  }),
}));

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/features/platform/api", async importOriginal => {
  const actual = await importOriginal<typeof import("@/features/platform/api")>();
  return { ...actual, platformFetch: api.fetch };
});

const operator = {
  user: { id: "operator-1", email: "op@example.test", display_name: "Operator", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: ["platform.operator", "catalog.moderate"],
};
const learner = {
  ...operator,
  user: { ...operator.user, id: "learner-1", display_name: "Learner" },
  permissions: [],
};

const report = {
  id: "report-1",
  listing_id: "listing-1",
  reason: "copyright",
  description: "Copied from another course.",
  state: "open",
  created_at: "2026-11-01T00:00:00Z",
};
const listing = {
  id: "listing-1",
  title: "Linear Algebra",
  description: "Vectors.",
  category: "mathematics",
  language: "en",
  topic: "Mathematics",
  level: "beginner",
  duration_minutes: 90,
  cover_url: null,
  rating_avg: null,
  rating_count: 0,
  price: "free",
  module_count: 1,
  lesson_count: 2,
  assessment_count: 0,
  creator: { id: "creator-1", display_name: "Ada Lovelace", avatar_url: null },
  state: "approved",
  commerce_available: false,
};
const audit = {
  id: "audit-1",
  listing_id: "listing-1",
  action: "takedown",
  reason: "Copyright claim upheld.",
  previous_state: "approved",
  new_state: "removed",
  created_at: "2026-11-01T00:00:00Z",
};

function serve() {
  api.fetch.mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    const url = new URL(path, "http://localhost");
    if (options?.method === "POST" && url.pathname.endsWith("/decision")) return { ok: true };
    if (url.pathname === "/platform-admin/reports") return { items: [report], next_cursor: null };
    if (url.pathname === "/platform-admin/listings") {
      const state = url.searchParams.get("state");
      if (state === "suspended") return { items: [{ ...listing, state: "suspended" }], next_cursor: null };
      if (state === "appealed") return { items: [{ ...listing, state: "appealed" }], next_cursor: null };
      return { items: [listing], next_cursor: null };
    }
    if (url.pathname === "/platform-admin/audit") return { items: [audit], next_cursor: null };
    throw new Error(`Unexpected request: ${path}`);
  });
}

function lastPost() {
  const call = api.fetch.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === "POST").at(-1);
  return { path: String(call?.[0]), body: (call?.[1] as { body?: unknown } | undefined)?.body };
}

beforeEach(() => {
  auth.session = operator;
  api.fetch.mockReset();
  serve();
});

afterEach(() => cleanup());

describe("Operator console guard", () => {
  it("renders the page-not-found state for a signed-in non-operator and makes no requests", async () => {
    auth.session = learner;
    render(<OperatorConsole />);
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Reports queue" })).toBeNull();
    expect(api.fetch).not.toHaveBeenCalled();
  });
});

describe("Reports queue", () => {
  it("takes a listing down only after a reason is typed", async () => {
    render(<OperatorConsole />);
    expect(await screen.findByText("Copied from another course.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take down" }));
    const confirm = await screen.findByRole("button", { name: "Confirm" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason (required)"), { target: { value: "Copyright claim upheld." } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => {
      const posted = lastPost();
      expect(posted.path).toBe("/platform-admin/reports/report-1/decision");
      expect(posted.body).toEqual({ decision: "takedown", reason: "Copyright claim upheld." });
    });
  });
});

describe("Listings and appeals", () => {
  it("restores a suspended listing with a reason", async () => {
    render(<OperatorConsole />);
    await screen.findByText("Copied from another course.");
    fireEvent.click(screen.getByRole("tab", { name: "Listings" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Suspended" }));
    expect(await screen.findByText("Linear Algebra")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    fireEvent.change(await screen.findByLabelText("Reason (required)"), { target: { value: "Claim resolved." } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      const posted = lastPost();
      expect(posted.path).toBe("/platform-admin/listings/listing-1/decision");
      expect(posted.body).toEqual({ decision: "restore", reason: "Claim resolved." });
    });
  });

  it("decides a pending appeal", async () => {
    render(<OperatorConsole />);
    await screen.findByText("Copied from another course.");
    fireEvent.click(screen.getByRole("tab", { name: "Appeals" }));
    expect(await screen.findByText("Pending appeals")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve appeal" }));
    fireEvent.change(await screen.findByLabelText("Reason (required)"), { target: { value: "Appeal upheld." } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      const posted = lastPost();
      expect(posted.path).toBe("/platform-admin/listings/listing-1/decision");
      expect(posted.body).toEqual({ decision: "approve", reason: "Appeal upheld." });
    });
  });

  it("shows the moderation audit trail", async () => {
    render(<OperatorConsole />);
    await screen.findByText("Copied from another course.");
    fireEvent.click(screen.getByRole("tab", { name: "Audit log" }));
    expect(await screen.findByText("Copyright claim upheld.")).toBeInTheDocument();
  });
});
