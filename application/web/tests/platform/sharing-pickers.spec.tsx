import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { GrantManager } from "@/features/platform/sharing/GrantManager";

initI18n("en");

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/features/platform/api", async importOriginal => {
  const actual = await importOriginal<typeof import("@/features/platform/api")>();
  return { ...actual, platformFetch: api.fetch };
});

const COURSE_ID = "3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

afterEach(() => cleanup());

describe("sharing pickers", () => {
  // Named failure: the course picker sends its title (or a label) instead of the course id.
  it("loads grants with the chosen course id, not its title", async () => {
    api.fetch.mockReset();
    api.fetch.mockImplementation(async (path: string) => {
      if (path === "/courses") return { items: [{ id: COURSE_ID, title: "Linear Algebra" }], next_cursor: null };
      if (path === `/courses/${COURSE_ID}/grants`) return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<GrantManager />);
    await waitFor(() => expect(screen.queryByText("Loading your courses…")).toBeNull());
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Course ID" }));
    fireEvent.click(await screen.findByTitle("Linear Algebra"));
    fireEvent.click(screen.getByRole("button", { name: "Load grants" }));
    await waitFor(() => expect(api.fetch).toHaveBeenLastCalledWith(`/courses/${COURSE_ID}/grants`));
  });
});
