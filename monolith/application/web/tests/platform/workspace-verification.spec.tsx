import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadSession, platformFetch } from "@/shared/api/platform";
import { WorkspacePage } from "@/features/platform/identity/WorkspacePage";

// Every key comes back wrapped, so a message that skips t() shows up as unwrapped English.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => `«${key}»`,
    i18n: { language: "en" },
  }),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({
    session: {
      user: { id: "u1", email: "alex@example.com", display_name: "Alex", email_verified: false },
      tenant: { id: "t1", name: "Workspace", kind: "personal" },
      memberships: [],
      csrf_token: "csrf",
    },
    accept: () => undefined,
  }),
}));

vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: vi.fn(), loadSession: vi.fn() };
});

function serve(failAt?: string) {
  vi.mocked(platformFetch).mockImplementation(((path: string) =>
    path === failAt
      ? Promise.reject("offline")
      : Promise.resolve(path === "/workspaces" ? { items: [], next_cursor: null } : {})) as never);
}

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
  vi.mocked(loadSession).mockReset().mockResolvedValue({} as never);
});
afterEach(() => cleanup());

// The failure these pin: verification messages in English for every language, because they skipped t().
describe("workspaces: email verification messages", () => {
  it("translates the failure of a verification request", async () => {
    serve("/auth/verification/request");
    render(<WorkspacePage />);
    fireEvent.click(await screen.findByRole("button", { name: "«Request verification email»" }));
    expect(await screen.findByText("«Verification request failed.»")).toBeInTheDocument();
  });

  it("translates the failure of a token confirmation", async () => {
    serve("/auth/verification/confirm");
    render(<WorkspacePage />);
    fireEvent.change(await screen.findByLabelText("«Verification token»"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "«Verify email»" }));
    expect(await screen.findByText("«Email verification failed.»")).toBeInTheDocument();
  });

  it("translates the confirmation of a verified email", async () => {
    serve();
    render(<WorkspacePage />);
    fireEvent.change(await screen.findByLabelText("«Verification token»"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "«Verify email»" }));
    expect(await screen.findByText("«Your email is verified.»")).toBeInTheDocument();
  });
});

// The failure these pin: the rest of the workspace page's own messages, still English in every language.
describe("workspaces: list, switch and create messages", () => {
  const row = { id: "w1", name: "Home", kind: "personal", role: "owner" };
  function serveWorkspaces(fail: { list?: boolean; switch?: boolean; create?: boolean }) {
    vi.mocked(platformFetch).mockImplementation(((path: string, options?: { method?: string }) => {
      if (path === "/workspaces" && !options?.method) {
        return fail.list ? Promise.reject("offline") : Promise.resolve({ items: [row], next_cursor: null });
      }
      if (path === "/workspaces/switch") return fail.switch ? Promise.reject("offline") : Promise.resolve({});
      if (path === "/workspaces") return fail.create ? Promise.reject("offline") : Promise.resolve({});
      return Promise.resolve({});
    }) as never);
  }

  it("translates the failure to load workspaces", async () => {
    serveWorkspaces({ list: true });
    render(<WorkspacePage />);
    expect(await screen.findByText("«Could not load workspaces.»")).toBeInTheDocument();
  });

  it("translates the failure to select a workspace", async () => {
    serveWorkspaces({ switch: true });
    render(<WorkspacePage />);
    fireEvent.click(await screen.findByRole("button", { name: "«Select workspace»" }));
    expect(await screen.findByText("«Workspace selection failed.»")).toBeInTheDocument();
  });

  it("translates the failure to create an organization", async () => {
    serveWorkspaces({ create: true });
    render(<WorkspacePage />);
    fireEvent.change(await screen.findByLabelText("«Organization name»"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "«Create organization»" }));
    expect(await screen.findByText("«Organization creation failed.»")).toBeInTheDocument();
  });

  it("translates the notice after an organization is created", async () => {
    serveWorkspaces({});
    render(<WorkspacePage />);
    fireEvent.change(await screen.findByLabelText("«Organization name»"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "«Create organization»" }));
    expect(
      await screen.findByText("«Organization created. Select it below to make it your active workspace.»"),
    ).toBeInTheDocument();
  });
});
