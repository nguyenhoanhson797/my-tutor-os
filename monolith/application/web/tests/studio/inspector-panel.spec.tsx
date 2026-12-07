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
  it("offers Settings, Style and AI Assist tabs for the selected block", () => {
    renderSelected();
    const tabs = within(screen.getByRole("tablist", { name: "Inspector sections" })).getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(["Settings", "Style", "AI Assist"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Properties" })).toBeNull();
  });

  it("starts on the block's settings and never on its content", () => {
    renderSelected();
    expect(screen.getByRole("combobox", { name: "Visibility" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Completion mode" })).toBeInTheDocument();
    // The quiz prompt is edited on the canvas, so the inspector has no textbox for it.
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
    expect(screen.getByText(/Block content is edited on the canvas/)).toBeInTheDocument();
  });

  it("moves between Settings and Style without keeping content on screen", () => {
    renderSelected();
    fireEvent.click(screen.getByRole("tab", { name: "Style" }));
    expect(screen.getByRole("combobox", { name: "Block tone" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Visibility" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.queryByRole("combobox", { name: "Block tone" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
  });

  it("points every block's content to the canvas instead of opening a second editor", () => {
    const content = contentOf([
      module("m1", "Module 1", 0, [
        lesson("l1", "Lesson 1", 0, [block("r1", "rich_text", { markdown: "Body" })]),
      ]),
    ]);
    renderWorkspace(<InspectorPanel />, { content, lessonId: "l1", blockId: "r1" });
    expect(screen.getByText(/Block content is edited on the canvas/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Rich text editor")).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Block toolbar" })).toBeNull();
  });

  it("shows lesson settings, an AI Assist tab and no block tabs when no block is selected", () => {
    renderWorkspace(<InspectorPanel />, { content: fixture(), lessonId: "l1" });
    expect(screen.getByRole("heading", { name: "Lesson settings" })).toBeInTheDocument();
    const tabs = within(screen.getByRole("tablist", { name: "Inspector sections" })).getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(["AI Assist"]);
  });

  it("no longer repeats the Content Blocks palette that the library already offers", () => {
    renderSelected();
    expect(screen.queryByText("Content Blocks")).toBeNull();
  });
});
