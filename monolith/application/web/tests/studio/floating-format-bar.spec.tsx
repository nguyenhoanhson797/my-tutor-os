import "./setup";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { FloatingFormatBar } from "@/features/studio/toolbar/FloatingFormatBar";
import { BlockCanvas } from "@/features/studio/canvas/BlockCanvas";
import {
  RichTextFormatProvider,
  useRichTextFormat,
  type RichTextFormatTarget,
} from "@/features/studio/toolbar/format-context";
import { useDraftHistoryShortcuts } from "@/features/studio/draft/useDraftHistoryShortcuts";
import { block, contentOf, lesson, makeDraft, module, renderWorkspace } from "./helpers";
import { canvasSettled, stubViewport } from "./lazy-canvas";

// The canvas is a next/dynamic chunk; warm it outside the per-test timeout so
// the first dynamic render does not race the 10 s async-util deadline on a cold
// vitest worker (item 474 PR-B).
beforeAll(async () => {
  await import("@/features/studio/canvas/CanvasDnd");
}, 120_000);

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

/** A DOMRect-shaped selection well inside the viewport. */
function selectionRect(): DOMRect {
  return {
    top: 200,
    bottom: 220,
    left: 100,
    right: 150,
    width: 50,
    height: 20,
    x: 100,
    y: 200,
    toJSON: () => ({}),
  } as DOMRect;
}

function targetWith(overrides: Partial<RichTextFormatTarget> = {}): RichTextFormatTarget {
  return {
    bold: vi.fn(),
    italic: vi.fn(),
    underline: vi.fn(),
    strike: vi.fn(),
    code: vi.fn(),
    bulletList: vi.fn(),
    numberedList: vi.fn(),
    link: vi.fn(),
    ...overrides,
  };
}

function Editor({ target }: { target: RichTextFormatTarget }) {
  const { register } = useRichTextFormat();
  return (
    <button type="button" onFocus={() => register({ target, anchor: selectionRect })}>
      Focused editor
    </button>
  );
}

function renderBar(target: RichTextFormatTarget) {
  return renderWorkspace(
    <RichTextFormatProvider>
      <Editor target={target} />
      <FloatingFormatBar />
    </RichTextFormatProvider>,
    { content: fixture(), lessonId: "l1", blockId: "b2" },
  );
}

describe("FloatingFormatBar", () => {
  // The failure this pins: a permanent formatting row in the builder.
  it("stays hidden until a text block is focused", () => {
    renderWorkspace(
      <RichTextFormatProvider>
        <FloatingFormatBar />
      </RichTextFormatProvider>,
      { content: fixture(), lessonId: "l1" },
    );
    expect(screen.queryByRole("toolbar", { name: "Text formatting" })).toBeNull();
  });

  it("offers bold, italic, link, list, code and more, and no block actions", () => {
    const target = targetWith();
    renderBar(target);
    expect(screen.queryByRole("toolbar", { name: "Text formatting" })).toBeNull();
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));

    const bar = screen.getByRole("toolbar", { name: "Text formatting" });
    for (const name of ["Bold", "Italic", "Link", "Bullet list", "Inline code", "More formatting"]) {
      expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(bar).queryByRole("button", { name: "Add block" })).toBeNull();
    expect(within(bar).queryByRole("button", { name: "Insert image" })).toBeNull();
    expect(within(bar).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("applies a format to the focused editor", () => {
    const target = targetWith();
    renderBar(target);
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    fireEvent.click(screen.getByRole("button", { name: "Inline code" }));
    expect(target.bold).toHaveBeenCalledTimes(1);
    expect(target.code).toHaveBeenCalledTimes(1);
  });

  // The failure this pins: clicking a format button blurs the BlockNote editor,
  // which unregisters the selection, so the click formats nothing.
  it("keeps focus in the editor when a format button is pressed", () => {
    renderBar(targetWith());
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    const bold = screen.getByRole("button", { name: "Bold" });
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    bold.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it("makes the overflow formats reachable without leaving the bar", async () => {
    const target = targetWith();
    renderBar(target);
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    fireEvent.click(screen.getByRole("button", { name: "More formatting" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Underline" }));
    expect(target.underline).toHaveBeenCalledTimes(1);
  });

  it("applies a link from the compact dialog", async () => {
    const target = targetWith();
    renderBar(target);
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Link URL" }), {
      target: { value: "https://example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply link" }));
    await waitFor(() => expect(target.link).toHaveBeenCalledWith("https://example.com"));
  });

  it("dismisses on Escape and on a pointer down outside the text surface", () => {
    renderBar(targetWith());
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    expect(screen.getByRole("toolbar", { name: "Text formatting" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("toolbar", { name: "Text formatting" })).toBeNull();

    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("toolbar", { name: "Text formatting" })).toBeNull();
  });

  // The failure this pins: on a phone the block's action bar and the format bar
  // stack on top of each other at the top edge of the block being edited.
  it("steps the block action bar aside while a text editor holds focus", async () => {
    // The canvas is a chunk of its own (item 474 PR-B): wait for it, then read.
    stubViewport();
    renderWorkspace(
      <RichTextFormatProvider>
        <Editor target={targetWith()} />
        <BlockCanvas />
      </RichTextFormatProvider>,
      { content: fixture(), lessonId: "l1", blockId: "b1" },
    );
    await canvasSettled();
    const addAfter = () => screen.queryByRole("button", { name: "Add block after" });
    expect(addAfter()).not.toBeNull();

    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    expect(addAfter()).toBeNull();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(addAfter()).not.toBeNull();
  });
});

function Shortcuts() {
  useDraftHistoryShortcuts();
  return <button type="button">Outside</button>;
}

describe("draft history shortcuts", () => {
  it("follows canUndo and canRedo from the keyboard", () => {
    const content = fixture();
    const draft = { ...makeDraft(content), canUndo: true, canRedo: false };
    renderWorkspace(<Shortcuts />, { content, draft });

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(draft.undo).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(draft.redo).not.toHaveBeenCalled();
  });

  it("leaves the browser's own undo alone inside a text field", () => {
    const content = fixture();
    const draft = { ...makeDraft(content), canUndo: true };
    renderWorkspace(
      <>
        <Shortcuts />
        <input aria-label="Field" />
      </>,
      { content, draft },
    );
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Field" }), { key: "z", ctrlKey: true });
    expect(draft.undo).not.toHaveBeenCalled();
  });
});
