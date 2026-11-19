import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AdminWorkspace } from "@/features/platform/admin/AdminWorkspace";

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/shared/api/platform", () => ({
  platformFetch: api.fetch,
  loadSession: api.session,
}));
vi.mock("@/features/platform/blocks/LessonBlocks", () => ({
  LessonBlocks: ({ mode }: { mode: string }) => <p>Renderer mode: {mode}</p>,
}));

beforeEach(() => {
  api.fetch.mockReset();
  api.session.mockResolvedValue({
    tenant: { id: "personal", kind: "personal" },
  });
});
afterEach(cleanup);

it("does not expose moderation controls when the server rejects operator authority", async () => {
  api.fetch.mockRejectedValue(new Error("Operator authority required"));
  render(<AdminWorkspace />);
  await screen.findByText("Operator authority required");
  expect(
    screen.queryByRole("button", { name: "Load moderation queue" }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "Load organization aggregates" }),
  ).toBeVisible();
});
