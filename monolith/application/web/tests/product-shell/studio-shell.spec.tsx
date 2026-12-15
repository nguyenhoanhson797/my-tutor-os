import { App } from "antd";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StudioShell, type StudioShellProps } from "@/features/product-shell/StudioShell";

const state = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/create/courses/c1/builder",
  useRouter: () => ({ push: state.push, replace: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "minutes" in options ? key.replace("{{minutes}}", String(options.minutes)) : key,
    i18n: { language: "en" },
  }),
}));

const shell = (props: Partial<StudioShellProps> = {}) => (
  <App>
    <StudioShell courseId="c1" courseTitle="Linear algebra" activeTab="builder" emailVerified {...props}>
      <h1>Builder body</h1>
    </StudioShell>
  </App>
);

async function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  return screen.findByRole("menu");
}

beforeEach(() => {
  state.push.mockClear();
});

describe("StudioShell", () => {
  it("shows the course, module and lesson as a breadcrumb", () => {
    render(shell({ moduleTitle: "Module 1", lessonTitle: "Vectors" }));
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Linear algebra" })).toHaveAttribute(
      "href",
      "/create/courses/c1/course",
    );
    expect(within(crumbs).getByText("Module 1")).toBeInTheDocument();
    expect(within(crumbs).getByText("Vectors")).toHaveAttribute("aria-current", "page");
  });

  it("shows only the course in the breadcrumb when nothing is selected", () => {
    render(shell());
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getAllByRole("listitem")).toHaveLength(1);
  });

  it("leaves navigation and the account to the shell's top bar", () => {
    render(shell());
    expect(screen.queryByRole("button", { name: "Open navigation" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Account" })).toBeNull();
  });

  // The failure this pins: Course, Settings and Preview pages with no page heading, so a screen reader has nothing to jump to.
  it.each([
    ["course", "Course"],
    ["settings", "Settings"],
    ["preview", "Preview"],
  ] as const)("names the %s page with a single h1", (activeTab, name) => {
    render(
      <App>
        <StudioShell courseId="c1" courseTitle="Linear algebra" activeTab={activeTab} emailVerified>
          <p>Page body</p>
        </StudioShell>
      </App>,
    );
    expect(screen.getAllByRole("heading", { level: 1 }).map(heading => heading.textContent)).toEqual([name]);
  });

  it("leaves a builder with a lesson selected the one h1 its lesson heading supplies", () => {
    render(shell({ lessonTitle: "Vectors" }));
    expect(screen.getAllByRole("heading", { level: 1 }).map(heading => heading.textContent)).toEqual([
      "Builder body",
    ]);
  });

  // The failure this pins: an empty builder (no lesson, so no lesson heading) with no page heading at all.
  it("names the builder when no lesson is selected", () => {
    render(
      <App>
        <StudioShell courseId="c1" courseTitle="Linear algebra" activeTab="builder" emailVerified>
          <p>Start your outline</p>
        </StudioShell>
      </App>,
    );
    expect(screen.getAllByRole("heading", { level: 1 }).map(heading => heading.textContent)).toEqual(["Builder"]);
  });

  it("navigates to Course settings from the overflow menu", async () => {
    render(shell());
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Course settings" }));
    expect(state.push).toHaveBeenCalledWith("/create/courses/c1/settings");
  });

  it("offers a Builder tab from the course, settings and preview pages", () => {
    render(shell({ activeTab: "settings" }));
    expect(screen.getByRole("link", { name: "Builder" })).toHaveAttribute(
      "href",
      "/create/courses/c1/builder",
    );
  });

  it("marks the Builder tab as the current section while already in the builder", () => {
    render(shell());
    expect(screen.getByRole("link", { name: "Builder" })).toHaveAttribute("aria-current", "page");
  });

  it("returns to the builder from the overflow menu", async () => {
    render(shell({ activeTab: "course" }));
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Builder" }));
    expect(state.push).toHaveBeenCalledWith("/create/courses/c1/builder");
  });

  it("focuses the More actions trigger before an overflow drawer action", async () => {
    const onOverflowAction = vi.fn(() => true);
    render(
      shell({
        overflowItems: [{ key: "toggle-outline", label: "Show block library" }],
        onOverflowAction,
      }),
    );
    const more = screen.getByRole("button", { name: "More actions" });
    await openMenu();
    const item = screen.getByRole("menuitem", { name: "Show block library" });
    act(() => item.focus());
    fireEvent.click(item);
    expect(onOverflowAction).toHaveBeenCalledWith("toggle-outline");
    expect(document.activeElement).toBe(more);
  });

  it("starts a new course from the overflow menu", async () => {
    render(shell());
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Create course" }));
    expect(state.push).toHaveBeenCalledWith("/learn/courses?new=1");
  });

  it("follows undo and redo availability from the overflow menu", async () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    render(shell({ canUndo: true, canRedo: false, onUndo, onRedo }));
    await openMenu();
    const undo = screen.getByRole("menuitem", { name: "Undo" });
    expect(undo).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Redo" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    fireEvent.click(undo);
    expect(onUndo).toHaveBeenCalledTimes(1);

    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Redo" }));
    expect(onRedo).not.toHaveBeenCalled();
  });

  // The failure this pins: a second row of section tabs competing with the bar.
  it("keeps the section switch and the actions in one header row", () => {
    render(shell({ lessonTitle: "Vectors" }));
    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("navigation", { name: "Course sections" }),
    ).toBeInTheDocument();
    expect(within(header).getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "Publish" })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "More actions" })).toBeInTheDocument();
    expect(screen.getAllByRole("banner")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Publish" })).toHaveLength(1);
  });

  it("shows no save time until a save timestamp exists", () => {
    render(shell());
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.queryByText(/Last saved/)).toBeNull();
    expect(screen.queryByText("Not saved yet")).toBeNull();
  });

  it("shows real minutes since the last save", () => {
    // Freeze the clock: the component derives the minute from Date.now(), so a real clock can
    // cross a minute boundary between building savedAt and rendering and read 4 instead of 3.
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T12:00:30.000Z"));
      render(shell({ savedAt: "2026-01-01T11:57:30.000Z" }));
      expect(screen.getByText("Last saved 3 minutes ago")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("disables Save draft while the draft cannot accept a batch", async () => {
    render(shell({ saveDisabled: true, onSave: vi.fn() }));
    await openMenu();
    expect(screen.getByRole("menuitem", { name: "Save draft" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("enables Publish and runs it when the user is verified and the draft is valid", () => {
    const onPublish = vi.fn();
    render(shell({ onPublish }));
    const publish = screen.getByRole("button", { name: "Publish" });
    expect(publish).toBeEnabled();
    fireEvent.click(publish);
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it("disables Publish with the verification reason when the user is unverified", async () => {
    render(shell({ emailVerified: false }));
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Publish" }).parentElement as HTMLElement);
    expect(await screen.findByText("Verify your email to publish.")).toBeInTheDocument();
  });

  it("disables Publish with the validation message when the draft has errors", async () => {
    render(shell({ validationError: "Lesson 2 has no objectives." }));
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Publish" }).parentElement as HTMLElement);
    expect(await screen.findByText("Lesson 2 has no objectives.")).toBeInTheDocument();
  });

  it("shows a success toast after a save that resolves", async () => {
    render(shell({ onSave: vi.fn().mockResolvedValue(undefined) }));
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Save draft" }));
    await waitFor(() => expect(screen.getByText("Draft saved")).toBeInTheDocument());
  });

  it("does not report success when the save fails", async () => {
    render(shell({ onSave: vi.fn().mockRejectedValue(new Error("")) }));
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Save draft" }));
    await waitFor(() =>
      expect(screen.getByText("Could not save the draft.")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Draft saved")).toBeNull();
  });
});
