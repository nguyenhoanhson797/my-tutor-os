import "./setup";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OutlineTree, resolveOutlineDrag } from "@/features/studio/outline/OutlineTree";
import { block, contentOf, lesson, makeDraft, module, renderWorkspace } from "./helpers";

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

beforeEach(() => {
  nav.push.mockReset();
});

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson("l1", "Intro", 0, [block("b1", "rich_text", { markdown: "Hello" })]),
      lesson("l2", "Quiz", 1, [
        block("b2", "quiz.true_false", { prompt: "True?", answer: { value: true } }),
      ]),
    ]),
    module("m2", "Module 2", 1, [lesson("l3", "Deep dive", 0)]),
  ]);
}

describe("OutlineTree", () => {
  it("renders collapsible modules with lesson and assessment counts", () => {
    const content = fixture();
    renderWorkspace(<OutlineTree />, { content });
    expect(screen.getByText("2 lessons · 1 assessment")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Collapse Module 1" }));
    expect(screen.queryByText("Intro")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Module 1" }));
    expect(screen.getByText("Intro")).toBeInTheDocument();
  });

  it("marks the selected lesson row with aria-current", () => {
    const content = fixture();
    renderWorkspace(<OutlineTree />, { content, lessonId: "l2" });
    const selected = screen.getByRole("button", { name: "Quiz" });
    expect(selected.closest("[aria-current]")).toHaveAttribute("aria-current", "true");
    expect(selected.closest("[class*='bg-accent']")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Intro" }).closest("[aria-current]")).toBeNull();
  });

  it("gives every builder outline control a 40px phone target while staying compact from lg", () => {
    const content = fixture();
    renderWorkspace(<OutlineTree />, { content });
    for (const name of [
      "Collapse Module 1",
      "Build lesson Intro",
      "Add lesson to Module 1",
      "Delete module Module 1",
      "Delete lesson Intro",
    ]) {
      const button = screen.getByRole("button", { name });
      expect(button.className).toContain("min-h-control");
      expect(button.className).toContain("min-w-control");
      expect(button.className).toContain("lg:min-h-0");
      expect(button.className).toContain("lg:min-w-0");
    }
    for (const name of ["Module 1", "Intro"]) {
      const title = screen.getByRole("button", { name });
      expect(title.className).toContain("min-h-control");
      expect(title.className).toContain("lg:min-h-0");
    }
    expect(screen.getByRole("button", { name: "Add module" }).className).toContain("min-h-control");
  });

  it("labels a quiz-only lesson as an assessment", () => {
    const content = fixture();
    renderWorkspace(<OutlineTree />, { content });
    expect(screen.getByLabelText("Assessment")).toBeInTheDocument();
    expect(screen.getByText("Quiz")).toBeInTheDocument();
  });

  it("moves a lesson with the keyboard: Space to pick up, arrows to move, Space to drop", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<OutlineTree />, { content });
    const row = screen.getByRole("group", { name: "Reorder lesson Intro" });
    row.focus();
    fireEvent.keyDown(row, { key: " ", code: "Space" });
    fireEvent.keyDown(row, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(row, { key: " ", code: "Space" });
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenCalledWith([
        { op: "move_lesson", id: "l1", module_id: "m1", index: 1 },
      ]),
    );
  });

  it("moves a module with the keyboard from the row itself", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<OutlineTree />, { content });
    const row = screen.getByRole("group", { name: "Reorder module Module 1" });
    row.focus();
    fireEvent.keyDown(row, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(row, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(row, { key: "Enter", code: "Enter" });
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenCalledWith([
        { op: "move_module", id: "m1", index: 1 },
      ]),
    );
  });

  it("drags a lesson to another module", () => {
    const content = fixture();
    expect(
      resolveOutlineDrag(
        content,
        { id: "l1", data: { kind: "lesson", moduleId: "m1", index: 0 } },
        { id: "m2", data: { kind: "module", moduleId: "m2" } },
      ),
    ).toEqual([{ op: "move_lesson", id: "l1", module_id: "m2", index: 1 }]);
  });

  it("drags a module to a new position (dropping on the following module is a no-op)", () => {
    const content = fixture();
    expect(
      resolveOutlineDrag(
        content,
        { id: "m1", data: { kind: "module", moduleId: "m1" } },
        { id: "m2", data: { kind: "module", moduleId: "m2" } },
      ),
    ).toEqual([]);
    content.modules.push(module("m3", "Module 3", 2, []));
    expect(
      resolveOutlineDrag(
        content,
        { id: "m1", data: { kind: "module", moduleId: "m1" } },
        { id: "m3", data: { kind: "module", moduleId: "m3" } },
      ),
    ).toEqual([{ op: "move_module", id: "m1", index: 1 }]);
  });

  it("renames a lesson inline", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<OutlineTree />, { content });
    fireEvent.doubleClick(screen.getByText("Intro"));
    const input = screen.getByLabelText("Lesson title");
    fireEvent.change(input, { target: { value: "Introduction" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenCalledWith([
        { op: "update_lesson", id: "l1", patch: { title: "Introduction" } },
      ]),
    );
  });

  it("asks for confirmation before deleting a lesson", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<OutlineTree />, { content });
    fireEvent.click(screen.getByRole("button", { name: "Delete lesson Intro" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenCalledWith([{ op: "remove_lesson", id: "l1" }]),
    );
  });

  it("keeps delete out of the row until hover or focus, and drops the folder and plus controls", () => {
    const content = fixture();
    renderWorkspace(<OutlineTree />, { content });
    for (const name of ["Delete lesson Intro", "Delete module Module 1"]) {
      const button = screen.getByRole("button", { name });
      // antd wraps the Popconfirm trigger in its own span; the hover wrapper is outside it.
      const reveal = button.closest("[class*='group-hover:opacity-100']");
      expect(reveal?.className).toContain("opacity-0");
      expect(reveal?.className).toContain("group-hover:opacity-100");
      expect(reveal?.className).toContain("group-focus-within:opacity-100");
    }
    expect(screen.queryByRole("button", { name: "Move lesson Intro" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move module Module 1" })).toBeNull();
    expect(document.querySelector(".lucide-folder")).toBeNull();
  });

  it("puts an add-lesson row at the bottom of each module and add-module below the last module", () => {
    const content = fixture();
    renderWorkspace(<OutlineTree />, { content });
    const rows = [...document.querySelectorAll("nav[aria-label='Course outline'] button")].map(
      button => button.getAttribute("aria-label") ?? button.textContent,
    );
    const module1LessonRows = screen.getAllByRole("button", { name: /^(Intro|Quiz)$/ });
    const addLesson1 = screen.getByRole("button", { name: "Add lesson to Module 1" });
    const addLesson2 = screen.getByRole("button", { name: "Add lesson to Module 2" });
    const addModule = screen.getByRole("button", { name: "Add module" });
    // Each add row follows the module's last lesson...
    expect(
      module1LessonRows[1].compareDocumentPosition(addLesson1) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Deep dive" }).compareDocumentPosition(addLesson2) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // ...and add-module follows every module row.
    expect(addLesson2.compareDocumentPosition(addModule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rows.filter(Boolean)).toContain("Add module");
  });

  it("adds modules and lessons as empty outline rows without opening the builder", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<OutlineTree />, { content });
    fireEvent.click(screen.getByRole("button", { name: "Add module" }));
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: "add_module",
        index: 2,
        module: expect.objectContaining({ title: "Module 3", lessons: [] }),
      }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Add lesson to Module 1" }));
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: "add_lesson",
        module_id: "m1",
        index: 2,
        lesson: expect.objectContaining({ title: "New lesson", blocks: [] }),
      }),
    ]);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("opens the builder on a lesson from its Build button", () => {
    const content = fixture();
    const selectLesson = vi.fn();
    renderWorkspace(<OutlineTree />, { content, selectLesson });
    fireEvent.click(screen.getByRole("button", { name: "Build lesson Intro" }));
    expect(selectLesson).toHaveBeenCalledWith("l1");
    expect(nav.push).toHaveBeenCalledWith("/create/courses/course/builder?lesson=l1");
  });

  it("refuses add, delete, rename and keyboard drag while the draft is blocked", () => {
    const content = fixture();
    const draft = { ...makeDraft(content), status: "invalid" as const };
    renderWorkspace(<OutlineTree />, { content, draft });

    expect(screen.getByRole("button", { name: "Add module" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Add module" }));
    fireEvent.click(screen.getByRole("button", { name: "Add lesson to Module 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete lesson Intro" }));

    fireEvent.doubleClick(screen.getByText("Intro"));
    const input = screen.getByLabelText("Lesson title");
    fireEvent.change(input, { target: { value: "Renamed while blocked" } });
    fireEvent.keyDown(input, { key: "Enter" });

    const row = screen.getByRole("group", { name: "Reorder lesson Intro" });
    row.focus();
    fireEvent.keyDown(row, { key: " ", code: "Space" });
    fireEvent.keyDown(row, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(row, { key: " ", code: "Space" });

    expect(draft.dispatch).not.toHaveBeenCalled();
  });
});
