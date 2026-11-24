import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import MemoryAccountSection from "@/features/settings/sections/MemoryAccountSection";

const mocks = vi.hoisted(() => ({ platformFetch: vi.fn() }));

vi.mock("@/shared/api/platform", () => ({
  platformFetch: (...args: unknown[]) => mocks.platformFetch(...args),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function backend(overrides: Record<string, unknown> = {}) {
  mocks.platformFetch.mockImplementation(
    async (path: string, init?: { method?: string }) => {
      const key = `${init?.method ?? "GET"} ${path}`;
      if (key in overrides) {
        const value = overrides[key];
        if (value instanceof Error) throw value;
        return value;
      }
      if (key === "GET /memory?limit=100")
        return { items: [{ id: "a" }, { id: "b" }], next_cursor: null };
      if (key === "GET /memory/preferences") return { personalization: true };
      throw new Error(`unexpected ${key}`);
    },
  );
}

const paths = () =>
  mocks.platformFetch.mock.calls.map(
    ([path, init]) => `${init?.method ?? "GET"} ${path}`,
  );

beforeEach(() => {
  mocks.platformFetch.mockReset();
});

it("reads the product memory endpoints and never the legacy consolidator settings", async () => {
  backend();
  render(<MemoryAccountSection />);

  expect(await screen.findByText("Saved facts")).toBeTruthy();
  expect(screen.getByText("2")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe(
    "/account/memory",
  );
  expect(paths().sort()).toEqual(["GET /memory/preferences", "GET /memory?limit=100"]);
  expect(paths().some((path) => path.includes("/api/memory/settings"))).toBe(false);
});

it("saves personalization through the product preferences endpoint", async () => {
  backend({ "PUT /memory/preferences": { personalization: false } });
  render(<MemoryAccountSection />);

  const toggle = await screen.findByRole("switch", {
    name: "Remember what helps me learn",
  });
  fireEvent.click(toggle);

  await waitFor(() =>
    expect(mocks.platformFetch).toHaveBeenCalledWith("/memory/preferences", {
      method: "PUT",
      body: { personalization: false },
    }),
  );
});

it("deletes everything with DELETE /memory after confirmation", async () => {
  backend({ "DELETE /memory": { facts: 2, notes: 0 } });
  render(<MemoryAccountSection />);

  fireEvent.click(await screen.findByRole("button", { name: "Delete everything" }));
  expect(paths()).not.toContain("DELETE /memory");
  fireEvent.click(await screen.findByRole("button", { name: "Yes, delete everything" }));

  await waitFor(() => expect(paths()).toContain("DELETE /memory"));
  expect(
    await screen.findByText("Everything your agent knew about you was deleted."),
  ).toBeTruthy();
});

it("a failed load shows one calm message with a retry", async () => {
  backend({ "GET /memory/preferences": new Error("boom") });
  render(<MemoryAccountSection />);

  expect(
    await screen.findByText("We couldn't load what your agent knows."),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
});
