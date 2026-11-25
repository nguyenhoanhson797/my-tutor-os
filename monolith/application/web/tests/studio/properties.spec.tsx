import "./setup";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InspectorPanel } from "@/features/studio/builder/InspectorPanel";
import { block, contentOf, lesson, module, renderWorkspace } from "./helpers";

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson("l1", "Lesson 1", 0, [
        block("b1", "heading", { text: "Heading text", level: 2 }),
        block("b2", "rich_text", { markdown: "Body" }),
      ]),
      lesson("l2", "Lesson 2", 1),
    ]),
  ]);
}

describe("InspectorPanel lesson settings", () => {
  it("edits the lesson title and estimated minutes", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<InspectorPanel />, { content, lessonId: "l1" });
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "New lesson title" } });
    fireEvent.blur(title);
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        { op: "update_lesson", id: "l1", patch: { title: "New lesson title" } },
      ]),
    );

    const minutes = screen.getByLabelText("Estimated time (minutes)");
    fireEvent.change(minutes, { target: { value: "20" } });
    fireEvent.blur(minutes);
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        { op: "update_lesson", id: "l1", patch: { estimated_minutes: 20 } },
      ]),
    );
  });

  it("changes difficulty", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<InspectorPanel />, { content, lessonId: "l1" });
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Difficulty" }));
    fireEvent.click(await screen.findByTitle("Intermediate"));
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        { op: "update_lesson", id: "l1", patch: { difficulty: "intermediate" } },
      ]),
    );
  });

  it("adds objectives as a bulleted list", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<InspectorPanel />, { content, lessonId: "l1" });
    fireEvent.click(screen.getByRole("button", { name: "Add objective" }));
    const objective = screen.getByLabelText("Objective 1");
    fireEvent.change(objective, { target: { value: "Explain HTTP" } });
    fireEvent.blur(objective);
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        { op: "update_lesson", id: "l1", patch: { objectives: ["Explain HTTP"] } },
      ]),
    );
  });

  it("picks prerequisites from the outline only", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<InspectorPanel />, { content, lessonId: "l1" });
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Prerequisites" }));
    fireEvent.click(await screen.findByTitle("Module 1"));
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        { op: "update_lesson", id: "l1", patch: { prerequisites: ["m1"] } },
      ]),
    );
    expect(screen.queryByText(/unknown/i)).toBeNull();
  });

  it("shows lesson settings without block tabs when no block is selected", () => {
    const content = fixture();
    renderWorkspace(<InspectorPanel />, { content, lessonId: "l1" });
    expect(screen.getByRole("heading", { name: "Lesson settings" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Style" })).toBeNull();
    expect(screen.queryByText("Select a block to change its style.")).toBeNull();
  });
});

describe("InspectorPanel block settings", () => {
  it("keeps the block content on the canvas and points there", () => {
    const content = fixture();
    renderWorkspace(<InspectorPanel />, { content, lessonId: "l1", blockId: "b1" });
    expect(screen.queryByLabelText("Heading text")).toBeNull();
    expect(screen.getByText(/Block content is edited on the canvas/)).toBeInTheDocument();
  });

  it("edits visibility, completion mode and required in Settings", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<InspectorPanel />, {
      content,
      lessonId: "l1",
      blockId: "b1",
    });

    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Visibility" }));
    fireEvent.click(await screen.findByTitle("Instructor only"));
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        expect.objectContaining({
          op: "update_block",
          id: "b1",
          block: expect.objectContaining({ visibility: "instructor" }),
        }),
      ]),
    );

    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Completion mode" }));
    fireEvent.click(await screen.findByTitle("Mark complete manually"));
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        expect.objectContaining({
          op: "update_block",
          id: "b1",
          block: expect.objectContaining({ completionPolicy: { mode: "manual", required: false } }),
        }),
      ]),
    );

    fireEvent.click(screen.getByRole("switch", { name: "Required" }));
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: "update_block",
        id: "b1",
        block: expect.objectContaining({ completionPolicy: { mode: "manual", required: true } }),
      }),
    ]);
  });

  it("maps the Style tab onto the block presentation tone", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<InspectorPanel />, {
      content,
      lessonId: "l1",
      blockId: "b1",
    });
    fireEvent.click(screen.getByRole("tab", { name: "Style" }));
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Block tone" }));
    fireEvent.click(await screen.findByTitle("Muted"));
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        expect.objectContaining({
          op: "update_block",
          id: "b1",
          block: expect.objectContaining({ presentation: { tone: "muted" } }),
        }),
      ]),
    );
  });
});
