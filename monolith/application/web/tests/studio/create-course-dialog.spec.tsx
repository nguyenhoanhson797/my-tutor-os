import "./setup";
import { App } from "antd";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateCourseDialog } from "@/features/studio/CreateCourseDialog";

const api = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  usePathname: () => "/learn/courses",
  useSearchParams: () => new URLSearchParams(),
}));

let created: { id: string; title: string };

function renderDialog(agentAvailable = false) {
  return render(
    <App>
      <CreateCourseDialog open agentAvailable={agentAvailable} onCancel={vi.fn()} />
    </App>,
  );
}

beforeEach(() => {
  api.mockReset();
  nav.push.mockReset();
  created = { id: "new", title: "Physics" };
  api.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (path === "/courses" && options?.method === "POST") {
      return { ...created, tenant_id: "tenant", description: "", revision: 1, modules: [] };
    }
    throw new Error(`Unexpected request: ${path}`);
  });
});

describe("CreateCourseDialog", () => {
  it("hides Create with AI until the agent panel exists", async () => {
    renderDialog(false);
    await screen.findByRole("dialog");
    expect(screen.queryByText("Create with AI")).toBeNull();
  });

  it("offers Create with AI when the agent is available and opens the builder with the panel", async () => {
    renderDialog(true);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Course title"), {
      target: { value: "Physics" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: /Create with AI/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create with AI" }));
    await waitFor(() =>
      expect(nav.push).toHaveBeenCalledWith("/create/courses/new/builder?agent=1"),
    );
    expect(api).toHaveBeenCalledWith(
      "/courses",
      expect.objectContaining({
        method: "POST",
        body: { title: "Physics", description: "", modules: [] },
      }),
    );
  });

  it("offers Build with your tutor and opens the chat with the first message", async () => {
    renderDialog(false);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Course title"), {
      target: { value: "Physics" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: /Build with your tutor/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Build with your tutor" }));
    await waitFor(() =>
      expect(nav.push).toHaveBeenCalledWith(
        `/learn/today?prompt=${encodeURIComponent("Build the course “Physics” with me.")}&send=1`,
      ),
    );
    // The tutor creates the course in chat; the dialog creates nothing itself.
    expect(api).not.toHaveBeenCalledWith("/courses", expect.anything());
  });

  it("creates a blank course and opens the course tab", async () => {
    created = { id: "blank", title: "Chemistry" };
    renderDialog();
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Course title"), {
      target: { value: "Chemistry" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/create/courses/blank/course"));
  });
});