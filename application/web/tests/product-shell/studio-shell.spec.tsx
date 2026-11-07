import { App } from "antd";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShellChromeProvider } from "@/features/app-shell/ShellChrome";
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

  it("has no account cluster or drawer button outside the app shell", () => {
    render(shell());
    expect(screen.queryByRole("button", { name: "Open navigation" })).toBeNull();
  });

  it("renders the shell's account cluster and a drawer opener", () => {
    const openMenu = vi.fn();
    render(
      <ShellChromeProvider value={{ account: <span>acct</span>, openMenu }}>
        {shell()}
      </ShellChromeProvider>,
    );
    expect(screen.getByText("acct")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(openMenu).toHaveBeenCalledTimes(1);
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

  it("starts a new course from the overflow menu", async () => {
    render(shell());
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Create course" }));
    expect(state.push).toHaveBeenCalledWith("/create?new=1");
  });

  it("follows undo and redo availability", () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    render(shell({ canUndo: true, canRedo: false, onUndo, onRedo }));
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(onRedo).not.toHaveBeenCalled();
  });

  it("shows Not saved yet until a save timestamp exists", () => {
    render(shell());
    expect(screen.getByText("Not saved yet")).toBeInTheDocument();
  });

  it("shows real minutes since the last save", () => {
    render(shell({ savedAt: new Date(Date.now() - 3 * 60_000).toISOString() }));
    expect(screen.getByText("Last saved 3 minutes ago")).toBeInTheDocument();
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
