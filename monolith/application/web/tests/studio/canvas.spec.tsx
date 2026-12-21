import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BlockCanvas, paletteDropOp } from "@/features/studio/canvas/BlockCanvas";
import { BuilderLayoutProvider, useBuilderLayout } from "@/features/studio/layout/BuilderLayout";
import { BLOCK_TYPES, createBlock } from "@/features/studio/model";
import { block, contentOf, lesson, makeDraft, module, renderWorkspace, workspace } from "./helpers";
import { canvasSettled, stubViewport } from "./lazy-canvas";
import type { AuthorBlock } from "@/shared/contracts/platform";

/**
 * The canvas resolves its drag context from its own chunk, so each test waits
 * for the canvas landmark before reading the blocks (`canvasSettled`). The
 * shared setup's `matchMedia` is a spy that `restoreAllMocks` removes between
 * tests, and the layout provider reads it on mount, so it is installed again
 * here. `canvasSettled` runs inside `act`, so it flushes the chunk in a way React
 * accepts as part of the render.
 */
beforeEach(() => {
  stubViewport();
});

// The canvas facade loads the drag context with next/dynamic, and that chunk
// pulls the builder's editor graph (@blocknote/react, ProseMirror, ...). Its
// first transform under vitest is slow on a cold worker; warm it here, outside
// the per-test timeout, so the first test's dynamic render is not racing the
// 10 s async-util deadline.
beforeAll(async () => {
  await import("@/features/studio/canvas/CanvasDnd");
}, 120_000);

/** The panels are columns from 1024px (left) and 1440px (right). */
function stubWide(matches: boolean) {
  stubViewport(() => matches);
  return () => stubViewport();
}

function DrawerHarness() {
  const { toggleOutline } = useBuilderLayout();
  return (
    <>
      <button type="button" aria-label="More actions" onClick={toggleOutline}>
        More
      </button>
      <BlockCanvas
        leftRail={
          <>
            <button type="button">Drawer first</button>
            <button type="button">Drawer last</button>
          </>
        }
      />
    </>
  );
}

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson("l1", "Lesson 1", 0, [
        block("b1", "heading", { text: "How HTTP works", level: 2 }),
        block("b2", "quiz.single_choice", {
          prompt: "What does a response return?",
          options: [
            { id: "o1", text: "Data or status" },
            { id: "o2", text: "A database" },
          ],
          answer: { option_id: "o1" },
          explanation: "The server returns a status and data.",
        }),
        block("b3", "flashcards", {
          cards: [{ id: "c1", front: "HTTP stands for?", back: "HyperText Transfer Protocol" }],
        }),
      ]),
    ]),
  ]);
}

function manyBlocks(count: number): AuthorBlock[] {
  return Array.from({ length: count }, (_, index) =>
    block(`bulk-${index}`, "heading", { text: `Heading ${index + 1}`, level: 3 }),
  );
}

describe("BlockCanvas", () => {
  it("renders the lesson hero and the learner look", async () => {
    const content = fixture();
    renderWorkspace(<BlockCanvas />, { content, lessonId: "l1", blockId: null });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Lesson 1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "How HTTP works" })).toBeInTheDocument();
    // The old footer row ("Lesson body · 3 blocks") is gone: the canvas ends at its content.
    expect(screen.queryByText("Lesson body")).toBeNull();
  });

  it("renders a quiz in the quiz panel and never adds a Check Answer button", async () => {
    renderWorkspace(<BlockCanvas />, { content: fixture(), lessonId: "l1" });
    const panel = (await screen.findByText("What does a response return?")).closest("fieldset");
    expect(panel?.className).toMatch(/quiz/);
    expect(screen.queryByRole("button", { name: /check answer/i })).toBeNull();
  });

  it("duplicates, moves and deletes a block from the hover bar", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<BlockCanvas />, {
      content,
      lessonId: "l1",
      blockId: "b2",
    });
    const duplicate = await screen.findByRole("button", { name: "Duplicate block" });
    fireEvent.click(duplicate);
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: "add_block",
        lesson_id: "l1",
        index: 2,
        block: expect.objectContaining({ type: "quiz.single_choice" }),
      }),
    ]);
    const add = (draft.dispatch as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0][0] as {
      block: AuthorBlock;
    };
    expect(add.block.id).not.toBe("b2");

    fireEvent.click(screen.getByRole("button", { name: "More block actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Move down" }));
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      { op: "move_block", id: "b2", lesson_id: "l1", index: 2 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Delete block" }));
    expect(draft.dispatch).toHaveBeenLastCalledWith([{ op: "remove_block", id: "b2" }]);
  });

  it("reorders a block with Space, arrow keys and Space", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<BlockCanvas />, {
      content,
      lessonId: "l1",
      blockId: "b1",
    });
    const [handle] = await screen.findAllByRole("button", { name: "Drag block" });
    handle.focus();
    fireEvent.keyDown(handle, { key: " ", code: "Space" });
    fireEvent.keyDown(handle, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(handle, { key: " ", code: "Space" });
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenCalledWith([
        { op: "move_block", id: "b1", lesson_id: "l1", index: 1 },
      ]),
    );
  });

  it("maps a palette drop onto add_block at the drop index", () => {
    expect(
      paletteDropOp("rich_text", "l1", {
        id: "drop-l1-2",
        data: { kind: "dropzone", lessonId: "l1", index: 2 },
      }),
    ).toEqual([
      expect.objectContaining({ op: "add_block", lesson_id: "l1", index: 2 }),
    ]);
  });

  it("offers an add-lesson action for an empty module", async () => {
    const content = contentOf([module("m1", "Empty module", 0, [])]);
    const { draft } = renderWorkspace(<BlockCanvas />, { content, lessonId: null });
    fireEvent.click(await screen.findByRole("button", { name: "Add lesson" }));
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: "add_lesson",
        module_id: "m1",
        index: 0,
        lesson: expect.objectContaining({ title: "New lesson" }),
      }),
    ]);
  });

  it("offers Add module when the course has no modules", async () => {
    const { draft } = renderWorkspace(<BlockCanvas />, { content: contentOf([]), lessonId: null });
    expect(await screen.findByText("Start your outline")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add module" }));
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: "add_module",
        index: 0,
        module: expect.objectContaining({ title: "Module 1" }),
      }),
    ]);
  });

  it("keeps both panels as drawers below their breakpoints, and as columns above them", async () => {
    const content = fixture();
    renderWorkspace(
      <BlockCanvas leftRail={<p>Library rail</p>} rightRail={<p>Inspector rail</p>} />,
      { content, lessonId: "l1" },
    );
    const library = (await screen.findByText("Library rail")).parentElement;
    const inspector = screen.getByText("Inspector rail").parentElement;
    expect(library?.className).toContain("absolute");
    expect(library?.className).toContain("lg:static");
    expect(inspector?.className).toContain("absolute");
    expect(inspector?.className).toContain("2xl:static");
    // The drawer openers belong to the one studio bar; the canvas keeps no bar of its own.
    expect(screen.queryByRole("button", { name: "Blocks" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Inspector" })).toBeNull();
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.queryByText("Lesson body")).toBeNull();
  });

  it("gives the 390 left drawer a modal focus contract and returns focus to its opener", async () => {
    const restore = stubWide(false);
    try {
      const content = fixture();
      render(
        <BuilderLayoutProvider userId="u1" active>
          {workspace(<DrawerHarness />, { content, lessonId: "l1" })}
        </BuilderLayoutProvider>,
      );
      const opener = await screen.findByRole("button", { name: "More actions" });
      await canvasSettled();
      opener.focus();
      fireEvent.click(opener);

      const drawer = document.getElementById("builder-outline") as HTMLElement;
      expect(drawer).not.toBeNull();
      expect(drawer).toHaveAttribute("role", "dialog");
      expect(drawer).toHaveAttribute("aria-modal", "true");
      expect(drawer).toHaveAttribute("aria-label", "Block Library");
      expect(drawer).toHaveAttribute("tabindex", "-1");
      expect(drawer.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toHaveTextContent("Drawer first");

      const first = screen.getByRole("button", { name: "Drawer first" });
      const last = screen.getByRole("button", { name: "Drawer last" });
      first.focus();
      fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(last);
      fireEvent.keyDown(last, { key: "Tab" });
      expect(document.activeElement).toBe(first);

      fireEvent.keyDown(first, { key: "Escape", code: "Escape" });
      expect(document.getElementById("builder-outline")).toBeNull();
      expect(document.activeElement).toBe(opener);
    } finally {
      restore();
    }
  });

  it("keeps the 1440 outline column a plain static column", async () => {
    const restore = stubWide(true);
    try {
      render(
        <BuilderLayoutProvider userId="u1" active>
          {workspace(<BlockCanvas leftRail={<button type="button">Library control</button>} />, {
            content: fixture(),
            lessonId: "l1",
          })}
        </BuilderLayoutProvider>,
      );
      await canvasSettled();
      const column = document.getElementById("builder-outline");
      expect(column).not.toBeNull();
      expect(column).not.toHaveAttribute("role");
      expect(column).not.toHaveAttribute("aria-modal");
      expect(column).not.toHaveAttribute("tabindex");
    } finally {
      restore();
    }
  });

  it("renders 150 blocks without super-linear cost", async () => {
    const large = contentOf([
      module("m1", "Module 1", 0, [lesson("l1", "Large lesson", 0, manyBlocks(150))]),
    ]);
    const small = contentOf([
      module("m1", "Module 1", 0, [lesson("l1", "Small lesson", 0, manyBlocks(15))]),
    ]);
    // A shared test run on CI can pause anywhere, so an absolute wall-clock
    // budget is a coin flip. Compare the same render at two sizes instead: the
    // 10x larger lesson may not cost more than the ratio below, which still
    // catches quadratic work but scales with the machine. Warm the path first
    // and keep the best of three so one GC pause cannot decide the test.
    const measure = async (content: typeof large) => {
      const warm = renderWorkspace(<BlockCanvas />, { content, lessonId: "l1", blockId: null });
      await canvasSettled();
      warm.unmount();
      let best = Number.POSITIVE_INFINITY;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const started = performance.now();
        const view = renderWorkspace(<BlockCanvas />, { content, lessonId: "l1", blockId: null });
        await canvasSettled();
        best = Math.min(best, performance.now() - started);
        view.unmount();
      }
      return best;
    };
    const smallMs = await measure(small);
    const largeMs = await measure(large);
    const final = renderWorkspace(<BlockCanvas />, { content: large, lessonId: "l1", blockId: null });
    await canvasSettled();
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(150);
    expect(largeMs).toBeLessThan(Math.max(1200, smallMs * 14));
    final.unmount();
  });
});

describe("blocked canvas", () => {
  it("hides block actions while the draft is blocked", async () => {
    const content = fixture();
    const draft = { ...makeDraft(content), status: "conflict" as const };
    renderWorkspace(<BlockCanvas />, { content, draft, lessonId: "l1", blockId: "b1" });
    await canvasSettled();
    expect(screen.queryByRole("button", { name: "Delete block" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Duplicate block" })).toBeNull();
    expect(draft.dispatch).not.toHaveBeenCalled();
  });
});

/** The card surfaces in DOM order, each with its content wrapper. */
function blockCards(): { card: HTMLElement; content: HTMLElement | null }[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-canvas-block-card]")).map(
    card => ({ card, content: card.querySelector<HTMLElement>("[data-canvas-block]") }),
  );
}

describe("block card geometry", () => {
  // Issue 591: a heading at the reading measure next to a quiz at the feature
  // measure makes the lesson column ragged; every block shares one width.
  it("gives every block type the full content width", async () => {
    const content = contentOf([
      module("m1", "Module 1", 0, [
        lesson("l1", "Lesson 1", 0, [
          block("b1", "heading", { text: "Heading", level: 2 }),
          block("b2", "quiz.single_choice", {
            prompt: "Question?",
            options: [
              { id: "o1", text: "One" },
              { id: "o2", text: "Two" },
            ],
            answer: { option_id: "o1" },
          }),
          block("b3", "flashcards", {
            cards: [{ id: "c1", front: "Front", back: "Back" }],
          }),
          block("b4", "rich_text", { markdown: "Prose" }),
        ]),
      ]),
    ]);
    renderWorkspace(<BlockCanvas />, { content, lessonId: "l1", blockId: "b1" });
    await canvasSettled();
    const cards = blockCards();
    expect(cards).toHaveLength(4);
    for (const { card } of cards) {
      expect(card.className).toContain("max-w-content-feature");
      expect(card.className).not.toContain("max-w-reading");
    }
  });

  // Issue 585: the selected card reserved 40px above its content for the action
  // bar, which is absolutely positioned and already overlays the card edge.
  it("leaves no padding band above the edited block, selected or not", async () => {
    renderWorkspace(<BlockCanvas />, { content: fixture(), lessonId: "l1", blockId: "b1" });
    await canvasSettled();
    const cards = blockCards();
    expect(cards).toHaveLength(3);
    const classes = cards.map(({ content }) => {
      expect(content).not.toBeNull();
      expect(content?.className).not.toContain("pt-10");
      return content?.className;
    });
    // The edited card keeps exactly the padding of its siblings.
    expect(new Set(classes).size).toBe(1);
  });
});

describe("leaving the inline editor", () => {
  // Issue 590: a click outside ends the edit on every block type, and the
  // focused field commits before the editor goes away.
  it("commits the focused field before a click outside closes the editor", async () => {
    const content = fixture();
    const selectBlock = vi.fn();
    const { draft } = renderWorkspace(<BlockCanvas />, {
      content,
      lessonId: "l1",
      blockId: "b3",
      selectBlock,
    });
    await canvasSettled();
    const field = await screen.findByLabelText("Front");
    field.focus();
    fireEvent.change(field, { target: { value: "Edited front" } });
    fireEvent.pointerDown(document.body);

    expect(draft.dispatch).toHaveBeenCalledWith([
      expect.objectContaining({
        op: "update_block",
        id: "b3",
        block: expect.objectContaining({
          data: expect.objectContaining({
            cards: [expect.objectContaining({ front: "Edited front" })],
          }),
        }),
      }),
    ]);
    expect(selectBlock).toHaveBeenCalledWith(null);
    const dispatchOrder = (draft.dispatch as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0];
    const selectOrder = selectBlock.mock.invocationCallOrder[0];
    expect(dispatchOrder).toBeLessThan(selectOrder);
  });

  it("keeps the editor when the pointer is inside it", async () => {
    const selectBlock = vi.fn();
    renderWorkspace(<BlockCanvas />, {
      content: fixture(),
      lessonId: "l1",
      blockId: "b3",
      selectBlock,
    });
    await canvasSettled();
    const field = await screen.findByLabelText("Front");
    fireEvent.pointerDown(field);
    expect(selectBlock).not.toHaveBeenCalled();
  });

  it("leaves on Escape", async () => {
    const selectBlock = vi.fn();
    renderWorkspace(<BlockCanvas />, {
      content: fixture(),
      lessonId: "l1",
      blockId: "b1",
      selectBlock,
    });
    await canvasSettled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(selectBlock).toHaveBeenCalledWith(null);
  });

  it.each(BLOCK_TYPES)("leaves the %s editor on a click outside", async type => {
    const selectBlock = vi.fn();
    const content = contentOf([
      module("m1", "Module 1", 0, [
        lesson("l1", "Lesson 1", 0, [block("b1", type, createBlock(type).data)]),
      ]),
    ]);
    renderWorkspace(<BlockCanvas />, { content, lessonId: "l1", blockId: "b1", selectBlock });
    await canvasSettled();
    fireEvent.pointerDown(document.body);
    expect(selectBlock).toHaveBeenCalledWith(null);
  });
});
