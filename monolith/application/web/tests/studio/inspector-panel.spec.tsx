import "./setup";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InspectorPanel } from "@/features/studio/builder/InspectorPanel";
import { block, contentOf, lesson, module, renderWorkspace } from "./helpers";

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson("l1", "Lesson 1", 0, [
        block("b1", "quiz.single_choice", {
          prompt: "What does a response return?",
          options: [
            { id: "o1", text: "Data or status" },
            { id: "o2", text: "A database" },
          ],
          answer: { option_id: "o1" },
          explanation: "The server returns a status and data.",
        }),
      ]),
    ]),
  ]);
}

function renderSelected() {
  return renderWorkspace(<InspectorPanel />, { content: fixture(), lessonId: "l1", blockId: "b1" });
}

describe("InspectorPanel", () => {
  it("offers Block Settings, Style and Advanced tabs for the selected block", () => {
    renderSelected();
    const tabs = within(screen.getByRole("tablist", { name: "Inspector sections" })).getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(["Block Settings", "Style", "Advanced"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Properties" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "AI Assist" })).toBeNull();
  });

  it("starts on the block's own editor", () => {
    renderSelected();
    expect(screen.getByRole("textbox", { name: "Question" })).toBeInTheDocument();
  });

  it("moves between Style and Advanced without keeping the editor on screen", () => {
    renderSelected();
    fireEvent.click(screen.getByRole("tab", { name: "Style" }));
    expect(screen.getByRole("combobox", { name: "Block tone" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Advanced" }));
    expect(screen.queryByRole("combobox", { name: "Block tone" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
  });

  it("points rich text editing to the canvas instead of opening a second editor", () => {
    const content = contentOf([
      module("m1", "Module 1", 0, [
        lesson("l1", "Lesson 1", 0, [block("r1", "rich_text", { markdown: "Body" })]),
      ]),
    ]);
    renderWorkspace(<InspectorPanel />, { content, lessonId: "l1", blockId: "r1" });
    expect(
      screen.getByText("Rich text is edited on the canvas. Select the block and type."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Rich text editor")).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Block toolbar" })).toBeNull();
  });

  it("shows lesson settings and no tabs when no block is selected", () => {
    renderWorkspace(<InspectorPanel />, { content: fixture(), lessonId: "l1" });
    expect(screen.getByRole("heading", { name: "Lesson settings" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("no longer repeats the Content Blocks palette that the library already offers", () => {
    renderSelected();
    expect(screen.queryByText("Content Blocks")).toBeNull();
  });
});
