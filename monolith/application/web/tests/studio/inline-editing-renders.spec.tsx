import "./setup";
import { useCallback, useState } from "react";
import { App } from "antd";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { BlockCanvas } from "@/features/studio/canvas/BlockCanvas";
import { StudioProvider } from "@/features/studio/StudioContext";
import { applyOps, type CourseContent, type DraftOp } from "@/features/studio/draft/applyOps";
import type { AuthorBlock } from "@/shared/contracts/platform";
import { block, contentOf, lesson, makeDraft, module } from "./helpers";
import { canvasSettled, stubViewport } from "./lazy-canvas";

// The canvas is a next/dynamic chunk; warm it outside the per-test timeout so
// the first dynamic render does not race the 10 s async-util deadline on a cold
// vitest worker (item 474 PR-B).
beforeAll(async () => {
  await import("@/features/studio/canvas/CanvasDnd");
}, 120_000);

const renders = vi.hoisted(() => new Map<string, number>());

vi.mock("@/shared/blocks/BlockView", () => ({
  BlockView: ({ block: value }: { block: AuthorBlock }) => {
    renders.set(value.id, (renders.get(value.id) ?? 0) + 1);
    return (
      <div data-testid={`learner-${value.id}`}>
        {value.type === "heading" ? (value.data as { text: string }).text : value.id}
      </div>
    );
  },
}));

const M = "10000000-0000-4000-8000-000000000001";
const L = "20000000-0000-4000-8000-000000000001";

// Stable callbacks: the real shell passes setters and refetchers that keep
// their identity, and a fresh one per render would repaint every card.
const selectLesson = vi.fn();
const selectBlock = vi.fn();
const reload = vi.fn();
const sync = vi.fn().mockResolvedValue(undefined);

function manyHeadings(count: number) {
  return contentOf([
    module(
      M,
      "Module 1",
      0,
      [
        lesson(
          L,
          "Lesson 1",
          0,
          Array.from({ length: count }, (_, index) =>
            block(`40000000-0000-4000-8000-${String(index).padStart(12, "0")}`, "heading", {
              text: `Heading ${index + 1}`,
              level: 3,
            }),
          ),
        ),
      ],
    ),
  ]);
}

function StatefulCanvas({ initial }: { initial: CourseContent }) {
  const [content, setContent] = useState(initial);
  // The real controller's dispatch is stable; a fresh function per render
  // would change the actions context and repaint every card by itself.
  const dispatch = useCallback((ops: DraftOp[]) => {
    setContent(current => (current ? applyOps(current, ops) : current));
  }, []);
  const draft = { ...makeDraft(initial), content, dispatch };
  return (
    <App>
      <StudioProvider
        courseId="course"
        draft={draft}
        lessonId={L}
        blockId={`40000000-0000-4000-8000-000000000005`}
        selectLesson={selectLesson}
        selectBlock={selectBlock}
        reload={reload}
        sync={sync}
      >
        <BlockCanvas />
      </StudioProvider>
    </App>
  );
}

describe("one block edit, one repaint", () => {
  it("does not re-render the sibling blocks when a block commits a keystroke", async () => {
    // The canvas is its own chunk (item 474 PR-B): settle it inside act, then
    // count the paints it produced, then drive one keystroke.
    stubViewport();
    renders.clear();
    render(<StatefulCanvas initial={manyHeadings(20)} />);
    await canvasSettled();

    // Every unselected block painted once on mount; the selected one is edited
    // in place, so it has no learner view at all.
    for (let index = 0; index < 20; index += 1) {
      if (index === 5) continue;
      const id = `40000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      expect(renders.get(id)).toBe(1);
    }
    expect(renders.get(`40000000-0000-4000-8000-000000000005`)).toBeUndefined();

    const field = screen.getByLabelText("Heading text");
    fireEvent.change(field, { target: { value: "Edited heading" } });
    fireEvent.blur(field);

    // The selected block keeps its editing surface; the 19 siblings stay put.
    for (let index = 0; index < 20; index += 1) {
      if (index === 5) continue;
      const id = `40000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      expect(renders.get(id)).toBe(1);
    }
    expect(screen.getByLabelText("Heading text")).toHaveValue("Edited heading");
    expect(screen.queryByDisplayValue("Heading 6")).toBeNull();
  });
});
