import "./setup";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BlockLibrary } from "@/features/studio/builder/BlockLibrary";
import { contentOf, lesson, makeDraft, module, renderWorkspace } from "./helpers";

function fixture() {
  return contentOf([module("m1", "Module 1", 0, [lesson("l1", "Lesson 1", 0)])]);
}

const TABS = ["Basic", "Interactive", "Media", "Advanced"];
const SECTIONS = ["Content", "Interactive", "Media", "Advanced"];

function sectionNames() {
  return SECTIONS.filter(name => screen.queryByRole("region", { name }) !== null);
}

describe("BlockLibrary", () => {
  it("offers four category tabs, none selected, with every section visible", () => {
    renderWorkspace(<BlockLibrary />, { content: fixture(), lessonId: "l1" });
    const tabs = within(screen.getByRole("tablist", { name: "Block categories" })).getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(TABS);
    for (const tab of tabs) expect(tab).toHaveAttribute("aria-selected", "false");
    expect(sectionNames()).toEqual(SECTIONS);
  });

  it("filters to one section when a tab is selected and clears when it is selected again", () => {
    renderWorkspace(<BlockLibrary />, { content: fixture(), lessonId: "l1" });
    const interactive = screen.getByRole("tab", { name: "Interactive" });
    fireEvent.click(interactive);
    expect(interactive).toHaveAttribute("aria-selected", "true");
    expect(sectionNames()).toEqual(["Interactive"]);
    fireEvent.click(interactive);
    expect(interactive).toHaveAttribute("aria-selected", "false");
    expect(sectionNames()).toEqual(SECTIONS);
  });

  it("maps the Basic tab to the Content section", () => {
    renderWorkspace(<BlockLibrary />, { content: fixture(), lessonId: "l1" });
    fireEvent.click(screen.getByRole("tab", { name: "Basic" }));
    expect(sectionNames()).toEqual(["Content"]);
  });

  it("searches inside the active tab and reports an empty result", () => {
    renderWorkspace(<BlockLibrary />, { content: fixture(), lessonId: "l1" });
    const search = screen.getByRole("textbox", { name: "Search blocks" });
    fireEvent.change(search, { target: { value: "quiz" } });
    expect(sectionNames()).toEqual(["Interactive"]);
    fireEvent.click(screen.getByRole("tab", { name: "Basic" }));
    expect(screen.getByText("No blocks match that search.")).toBeInTheDocument();
  });

  it("lays the tiles out three to a row", () => {
    renderWorkspace(<BlockLibrary />, { content: fixture(), lessonId: "l1" });
    const tile = within(screen.getByRole("region", { name: "Content" })).getAllByRole("button")[0];
    expect(tile.closest("[class*='grid-cols']")?.className).toMatch(/grid-cols-3/);
  });

  it("still inserts a block while a tab is selected", () => {
    const { draft } = renderWorkspace(<BlockLibrary />, { content: fixture(), lessonId: "l1" });
    fireEvent.click(screen.getByRole("tab", { name: "Basic" }));
    fireEvent.click(screen.getByRole("button", { name: "Text block" }));
    expect(draft.dispatch).toHaveBeenCalledWith([
      expect.objectContaining({ op: "add_block", lesson_id: "l1" }),
    ]);
  });

  it("disables every tile while the draft is blocked", () => {
    const content = fixture();
    const draft = { ...makeDraft(content), status: "conflict" as const };
    renderWorkspace(<BlockLibrary />, { content, draft, lessonId: "l1" });
    for (const tile of within(screen.getByRole("region", { name: "Content" })).getAllByRole("button")) {
      expect(tile).toBeDisabled();
    }
  });
});
