import "./setup";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BlockToolbar } from "@/features/studio/toolbar/BlockToolbar";
import { RichTextFormatProvider, useRichTextFormat } from "@/features/studio/toolbar/format-context";
import { block, contentOf, lesson, makeDraft, module, renderWorkspace } from "./helpers";

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson("l1", "Lesson 1", 0, [
        block("b1", "heading", { text: "First", level: 2 }),
        block("b2", "rich_text", { markdown: "Second" }),
      ]),
    ]),
  ]);
}

function FakeEditor({ onBold }: { onBold: () => void }) {
  const { register } = useRichTextFormat();
  return (
    <button
      type="button"
      onFocus={() =>
        register({
          bold: onBold,
          italic: vi.fn(),
          underline: vi.fn(),
          strike: vi.fn(),
          code: vi.fn(),
          bulletList: vi.fn(),
          numberedList: vi.fn(),
          link: vi.fn(),
        })
      }
      onBlur={() => register(null)}
    >
      Focused editor
    </button>
  );
}

describe("BlockToolbar", () => {
  it("inserts the chosen block after the selection", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<BlockToolbar />, {
      content,
      lessonId: "l1",
      blockId: "b1",
    });
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Text block" }));
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenCalledWith([
        expect.objectContaining({ op: "add_block", lesson_id: "l1", index: 1 }),
      ]),
    );
  });

  it("follows canUndo and canRedo on buttons and shortcuts", () => {
    const content = fixture();
    const draft = {
      ...makeDraft(content),
      canUndo: true,
      canRedo: false,
    };
    renderWorkspace(<BlockToolbar />, { content, draft });
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(draft.undo).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(draft.redo).not.toHaveBeenCalled();
  });

  it("applies formatting only to a focused rich text editor", () => {
    const content = fixture();
    const onBold = vi.fn();
    renderWorkspace(
      <RichTextFormatProvider>
        <FakeEditor onBold={onBold} />
        <BlockToolbar />
      </RichTextFormatProvider>,
      { content, lessonId: "l1", blockId: "b1" },
    );
    expect(screen.getByRole("button", { name: "Bold" })).toBeDisabled();
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    expect(screen.getByRole("button", { name: "Bold" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(onBold).toHaveBeenCalledTimes(1);
  });
  it("drops insert and history actions in format-only mode", () => {
    const content = fixture();
    renderWorkspace(<BlockToolbar formatOnly />, { content, lessonId: "l1", blockId: "b1" });
    expect(screen.queryByRole("button", { name: "Add block" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Insert image" })).toBeNull();
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
  });

  // The failure this pins: clicking a format button blurs the BlockNote editor,
  // which unregisters the target, so the click formats nothing.
  it("keeps focus in the editor when a format button is pressed", () => {
    const content = fixture();
    const onBold = vi.fn();
    renderWorkspace(
      <RichTextFormatProvider>
        <FakeEditor onBold={onBold} />
        <BlockToolbar />
      </RichTextFormatProvider>,
      { content, lessonId: "l1", blockId: "b1" },
    );
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    const bold = screen.getByRole("button", { name: "Bold" });
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    bold.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    fireEvent.click(bold);
    expect(onBold).toHaveBeenCalledTimes(1);
  });
});
