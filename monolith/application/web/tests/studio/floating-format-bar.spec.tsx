import "./setup";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { FloatingFormatBar, place } from "@/features/studio/toolbar/FloatingFormatBar";
import { BlockCanvas } from "@/features/studio/canvas/BlockCanvas";
import {
  RichTextFormatProvider,
  useRichTextFormat,
  type FormatControl,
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

  // Issue 593: the bar carries the block's own controls (heading level, list
  // type) instead of the block repeating them inside its content.
  it("renders the block's controls with their state and runs them", () => {
    const onHeading = vi.fn();
    const controls: FormatControl[] = [
      { id: "heading-2", label: "Heading 2", text: "H2", active: true, run: onHeading },
      { id: "heading-3", label: "Heading 3", text: "H3", active: false, run: vi.fn() },
    ];
    function HeadingEditor() {
      const { register } = useRichTextFormat();
      return (
        <button
          type="button"
          onFocus={() => register({ anchor: selectionRect, controls })}
        >
          Focused heading
        </button>
      );
    }
    renderWorkspace(
      <RichTextFormatProvider>
        <HeadingEditor />
        <FloatingFormatBar />
      </RichTextFormatProvider>,
      { content: fixture(), lessonId: "l1", blockId: "b1" },
    );
    fireEvent.focus(screen.getByRole("button", { name: "Focused heading" }));

    const bar = screen.getByRole("toolbar", { name: "Text formatting" });
    expect(within(bar).getByRole("button", { name: "Heading 2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(bar).getByRole("button", { name: "Heading 3" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // No text actions were registered, so the bar is only the block controls.
    expect(within(bar).queryByRole("button", { name: "Bold" })).toBeNull();
    expect(within(bar).queryByRole("button", { name: "More formatting" })).toBeNull();

    fireEvent.click(within(bar).getByRole("button", { name: "Heading 2" }));
    expect(onHeading).toHaveBeenCalledTimes(1);
  });

  it("keeps list types in the bar and out of the overflow menu", async () => {
    const target = targetWith();
    renderBar(target);
    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));

    const bar = screen.getByRole("toolbar", { name: "Text formatting" });
    fireEvent.click(within(bar).getByRole("button", { name: "Numbered list" }));
    expect(target.numberedList).toHaveBeenCalledTimes(1);

    fireEvent.click(within(bar).getByRole("button", { name: "More formatting" }));
    expect(await screen.findByRole("menuitem", { name: "Underline" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Numbered list" })).toBeNull();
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
    const selectBlock = vi.fn();
    renderWorkspace(
      <RichTextFormatProvider>
        <Editor target={targetWith()} />
        <BlockCanvas />
      </RichTextFormatProvider>,
      { content: fixture(), lessonId: "l1", blockId: "b1", selectBlock },
    );
    await canvasSettled();
    const addAfter = () => screen.queryByRole("button", { name: "Add block after" });
    expect(addAfter()).not.toBeNull();

    fireEvent.focus(screen.getByRole("button", { name: "Focused editor" }));
    expect(addAfter()).toBeNull();

    // One Escape dismisses the bar; the block stays selected (QA N3). The bar
    // claims the key (dispatchEvent false = default prevented) so the canvas
    // handler behind it does not also dismiss the selection.
    expect(fireEvent.keyDown(document, { key: "Escape" })).toBe(false);
    expect(addAfter()).not.toBeNull();
    expect(selectBlock).not.toHaveBeenCalledWith(null);
  });

  // Issue 593: the heading block used to repeat a level select inside its card;
  // the floating bar owns the level now.
  it("edits a heading level from the floating bar, not from inside the block", async () => {
    stubViewport();
    const { draft } = renderWorkspace(
      <RichTextFormatProvider>
        <BlockCanvas />
      </RichTextFormatProvider>,
      { content: fixture(), lessonId: "l1", blockId: "b1" },
    );
    await canvasSettled();
    const field = await screen.findByLabelText("Heading text");
    expect(screen.queryByRole("combobox", { name: "Heading level" })).toBeNull();

    fireEvent.focus(field);
    const bar = await screen.findByRole("toolbar", { name: "Text formatting" });
    expect(within(bar).getByRole("button", { name: "Heading 2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(within(bar).getByRole("button", { name: "Heading 4" }));
    expect(draft.dispatch).toHaveBeenCalledWith([
      expect.objectContaining({
        op: "update_block",
        id: "b1",
        block: expect.objectContaining({
          data: expect.objectContaining({ level: 4 }),
        }),
      }),
    ]);
  });

  // QA B1: the bar is a portal, not a child of the block. Tab from the field
  // moves real focus onto the level buttons (the editor's Tab handler), which
  // blurs the field: the bar used to unregister there and unmount the button
  // mid-interaction, so the level was mouse-only. The order of the two commits
  // is asserted too: the field's text first, then the level.
  it("keeps the heading level controls mounted when Tab moves focus onto them", async () => {
    stubViewport();
    const content = contentOf([
      module("m1", "Module 1", 0, [
        lesson("l1", "Lesson 1", 0, [block("b1", "heading", { text: "First", level: 2 })]),
      ]),
    ]);
    const { draft } = renderWorkspace(
      <RichTextFormatProvider>
        <BlockCanvas />
      </RichTextFormatProvider>,
      { content, lessonId: "l1", blockId: "b1" },
    );
    await canvasSettled();
    const field = await screen.findByLabelText("Heading text");
    // A real focus (not just the event): the later Tab must actually blur it.
    act(() => field.focus());
    const bar = await screen.findByRole("toolbar", { name: "Text formatting" });
    const h2 = within(bar).getByRole("button", { name: "Heading 2" });
    const h3 = within(bar).getByRole("button", { name: "Heading 3" });

    // A pending text edit, so the blur commit and the level commit can be told
    // apart by order.
    fireEvent.change(field, { target: { value: "First!" } });

    // Tab really moves focus (and blurs the field) onto the toolbar's first
    // button; the bar must survive, and the generic block actions with it
    // (QA N2).
    fireEvent.keyDown(field, { key: "Tab" });
    expect(h2).toHaveFocus();
    expect(screen.getByRole("button", { name: "Add block after" })).toBeInTheDocument();
    expect(h2).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(h3);
    const calls = (draft.dispatch as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0][0]).toEqual(
      expect.objectContaining({
        op: "update_block",
        id: "b1",
        block: expect.objectContaining({ data: expect.objectContaining({ text: "First!" }) }),
      }),
    );
    expect(calls[1][0][0]).toEqual(
      expect.objectContaining({
        op: "update_block",
        id: "b1",
        block: expect.objectContaining({ data: expect.objectContaining({ level: 3 }) }),
      }),
    );
  });

  // The same failure, with the explicit blur+relatedTarget a keyboard move
  // produces: the button must survive the field's blur.
  it("keeps the level button when the field blurs towards it", async () => {
    stubViewport();
    const { draft } = renderWorkspace(
      <RichTextFormatProvider>
        <BlockCanvas />
      </RichTextFormatProvider>,
      { content: fixture(), lessonId: "l1", blockId: "b1" },
    );
    await canvasSettled();
    const field = await screen.findByLabelText("Heading text");
    fireEvent.focus(field);
    const bar = await screen.findByRole("toolbar", { name: "Text formatting" });
    const h4 = within(bar).getByRole("button", { name: "Heading 4" });

    fireEvent.blur(field, { relatedTarget: h4 });
    expect(h4).toBeInTheDocument();
    fireEvent.click(h4);
    expect(draft.dispatch).toHaveBeenCalledWith([
      expect.objectContaining({
        op: "update_block",
        id: "b1",
        block: expect.objectContaining({ data: expect.objectContaining({ level: 4 }) }),
      }),
    ]);
  });
});

describe("format bar placement", () => {
  const selection = { top: 300, bottom: 320, left: 400, width: 120 } as DOMRect;
  const viewport = { width: 1440, height: 900 };

  it("places the text bar over the selection", () => {
    expect(place(selection, viewport)).toMatchObject({
      top: 292,
      transform: "translate(-50%, -100%)",
    });
  });

  // QA N2: block controls open under the field so the card's action bar, above
  // it, stays visible and reachable.
  it("places block controls under the field", () => {
    expect(place(selection, viewport, true)).toMatchObject({
      top: 328,
      transform: "translateX(-50%)",
    });
  });

  it("flips block controls above when the bottom is too close", () => {
    const low = { ...selection, top: 860, bottom: 880 } as DOMRect;
    expect(place(low, viewport, true)).toMatchObject({
      transform: "translate(-50%, -100%)",
    });
  });

  it("clamps the bar inside both edges", () => {
    const nearLeft = { ...selection, left: 0, width: 20 } as DOMRect;
    const nearRight = { ...selection, left: 1420, width: 20 } as DOMRect;
    const left = Number.parseFloat(String(place(nearLeft, viewport).left));
    const right = Number.parseFloat(String(place(nearRight, viewport).left));
    expect(left).toBeGreaterThanOrEqual(172);
    expect(right).toBeLessThanOrEqual(1440 - 172);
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
