import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/features/platform/api";
import { NotificationsPage } from "@/features/learner-home/NotificationsPage";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/features/platform/api", async () => {
  const actual = await vi.importActual<typeof import("@/features/platform/api")>(
    "@/features/platform/api",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const notifications = {
  items: [
    {
      id: "n1",
      kind: "invite",
      title: "Course invitation",
      body: "You were invited to a course.",
      ref: "/invites/token",
      created_at: "2026-04-29T10:00:00Z",
      read: false,
    },
    {
      id: "n2",
      kind: "listing",
      title: "Listing approved",
      body: "Your course is public.",
      ref: "/courses/1",
      created_at: "2026-04-28T10:00:00Z",
      read: true,
    },
  ],
  next_cursor: null,
};

function respond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/notifications") return notifications;
  if (base === "/notifications/unread-count") return { count: 1 };
  return {};
}

beforeEach(() => {
  vi.mocked(platformFetch).mockImplementation(async (path: string) => respond(path) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("notifications", () => {
  it("lists notifications and marks unread items read", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === "/notifications/read" && options?.method === "POST") return { updated: 1 } as never;
      return respond(path) as never;
    });
    render(<NotificationsPage />);

    expect(await screen.findByText("Course invitation")).toBeInTheDocument();
    expect(screen.getByText("Listing approved")).toBeInTheDocument();
    expect(screen.getByText("Unread 1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));

    await waitFor(() =>
      expect(
        vi
          .mocked(platformFetch)
          .mock.calls.some(([path]) => String(path) === "/notifications/read"),
      ).toBe(true),
    );
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(([path]) => String(path) === "/notifications/read");
    expect(call?.[1]).toMatchObject({ method: "POST", body: { ids: ["n1"] } });
    await waitFor(() => expect(screen.getAllByText("Read").length).toBeGreaterThan(0));
  });

  it("shows loading, empty and error states", async () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    const { unmount } = render(<NotificationsPage />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/notifications") return { items: [], next_cursor: null } as never;
      if (base === "/notifications/unread-count") return { count: 0 } as never;
      return {} as never;
    });
    const empty = render(<NotificationsPage />);
    expect(await screen.findByText("No notifications yet.")).toBeInTheDocument();
    empty.unmount();

    vi.mocked(platformFetch).mockImplementation(async () => {
      throw new Error("offline");
    });
    render(<NotificationsPage />);
    expect(await screen.findByText("Your notifications could not be loaded.")).toBeInTheDocument();
  });

  it("shows the unread count once on the page, with no second bell", async () => {
    render(<NotificationsPage />);
    expect(await screen.findByText("Unread 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Notifications, 1 unread" })).not.toBeInTheDocument();
  });

  it("does not report zero unread when the unread count request fails", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/notifications/unread-count") throw new Error("offline");
      return respond(path) as never;
    });
    render(<NotificationsPage />);

    expect(await screen.findByText("Course invitation")).toBeInTheDocument();
    expect(screen.getByText("Unread count unavailable.")).toBeInTheDocument();
    expect(screen.queryByText("Unread 0")).not.toBeInTheDocument();
  });
});
